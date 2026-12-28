-- 1. Run in: **Dev** — project nnxrmaiinbmxfwzefbwx
--    https://supabase.com/dashboard/project/nnxrmaiinbmxfwzefbwx/sql/new
-- 2. After testing on the dev link, run in: **Mumbai (prod)** — project nptxjfvkqjuekgkspemu
--    https://supabase.com/dashboard/project/nptxjfvkqjuekgkspemu/sql/new
-- Check the project ref in the address bar before running.
--
-- 22 Dec 2026 — Payments v1, PR 1b (ROADMAP #139): receipts, payment lines, the save / void functions, backfill.
-- Task: claude/coachboard-payments-v1-dec22.md. Decisions D1 to D6: claude/coachboard-payments-v1-step0.md.
--
-- Additive only: no DROP, DELETE or TRUNCATE (CLAUDE.md Rule #1). Safe to run twice. Nothing in the app uses it yet.
-- Running this file does NOT add any receipt: the backfill is Steps 2 and 3 at the end, run by hand.
--
-- What it does
--   * fee_receipts (money received), fee_payments (what each receipt paid for), receipt_counters (receipt numbers).
--     Browser logins only read the first two (and nothing of the counters); every write goes through the functions.
--   * memberships: cancelled_at / cancelled_by / cancel_reason, and request_id (which save created the period).
--     Browser logins can't set these four (trigger protect_membership_payment_columns).
--   * companies: receipt_prefix, receipt_address. The owner may change these two as well as the logo / banner.
--   * record_payment(payload), check_payment_ref(p_ref), void_receipt(p_receipt_id, p_reason, p_cancel_period).
--   * gym_membership_status(), pt_membership_status(), extend_membership_end(): same as before, but skip cancelled periods.
--   * payments_backfill(p_cutoff, p_apply): SQL Editor only. A dry run unless p_apply is true.
--
-- Who reads what: owner, managers with money = their company's receipts; a manager without money = only the ones they
-- entered today; super admin = all (Remove partner needs this); coaches / senseis / clients = nothing.

-- ---------------------------------------------------------------------------------------------
-- Step 0 — before the first run (read-only). Expect 4 rows, all true. If one is false, stop and send it to Claude:
-- the live function is not the one in the repo, and Step 1 would overwrite it. (After Step 1 they are all false.)
-- ---------------------------------------------------------------------------------------------
-- select p.proname, md5(regexp_replace(p.prosrc, '\s+', '', 'g')) = v.want as as_expected
--   from (values ('protect_company_columns', 'bf7c2a92ecfebc2c1281e9d6347056db'),
--                ('gym_membership_status',   '6e8a0594882d11578dcf2e510fa7c484'),
--                ('pt_membership_status',    '4b2da184a2f62aefe8adb66d14c6862f'),
--                ('extend_membership_end',   '5f6eb42d8e8e33b05760a8ac681f9f54')) as v(name, want)
--   join pg_proc p on p.proname = v.name and p.pronamespace = 'public'::regnamespace;

-- ---------------------------------------------------------------------------------------------
-- Step 1 — the change (run the whole file)
-- ---------------------------------------------------------------------------------------------
begin;

-- ── 1. Columns and tables ────────────────────────────────────────────────────────────────────────
alter table public.companies add column if not exists receipt_prefix  text;
alter table public.companies add column if not exists receipt_address text;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'companies_receipt_prefix_check') then
    alter table public.companies add constraint companies_receipt_prefix_check
      check (receipt_prefix is null or receipt_prefix ~ '^[A-Z0-9-]{2,12}$');
  end if;
  if not exists (select 1 from pg_constraint where conname = 'companies_receipt_address_check') then
    alter table public.companies add constraint companies_receipt_address_check
      check (receipt_address is null or char_length(receipt_address) <= 300);
  end if;
end $$;

alter table public.memberships add column if not exists cancelled_at  timestamptz;
alter table public.memberships add column if not exists cancelled_by  uuid references public.profiles(id);
alter table public.memberships add column if not exists cancel_reason text;
alter table public.memberships add column if not exists request_id    uuid;
comment on column public.memberships.amount_paid is 'From Payments v1: the price of the period. Money received = fee_payments on non-void receipts.';
comment on column public.memberships.request_id is 'The record_payment() call that created this period (null = entered another way). A retry finds it here when nothing was paid.';
create index if not exists memberships_request
  on public.memberships(company_id, request_id) where request_id is not null;

-- One row per payment received
create table if not exists public.fee_receipts (
  id            uuid primary key default gen_random_uuid(),
  company_id    uuid not null references public.companies(id),
  receipt_no    text,                  -- null only for legacy rows
  period        text,                  -- '26-27' (India) or '2027'
  seq           int,
  issued_on     date not null,         -- the day the money was received ("Paid on"); legacy: the period's start
  payer_name    text,
  payer_phone   text,
  mode          text not null check (mode in ('cash','upi','card','bank','cheque','other','not_recorded')),
  mode_ref      text,                  -- optional; upper case, no spaces
  total         numeric(10,2) not null check (total >= 0),
  currency      text,
  collected_by  uuid references public.profiles(id),
  share_token   text unique,
  legacy        boolean not null default false,
  voided_at     timestamptz,
  voided_by     uuid references public.profiles(id),
  void_reason   text,
  request_id    uuid,                  -- set when the Paid sheet opens; a retry returns the first receipt
  created_by    uuid references public.profiles(id),
  created_at    timestamptz not null default now(),
  constraint fee_receipts_numbered check (legacy or (receipt_no is not null and share_token is not null))
);
create unique index if not exists fee_receipts_no
  on public.fee_receipts(company_id, receipt_no) where receipt_no is not null;
create unique index if not exists fee_receipts_request
  on public.fee_receipts(company_id, request_id) where request_id is not null;
create index if not exists fee_receipts_company_day on public.fee_receipts(company_id, issued_on);
create index if not exists fee_receipts_ref
  on public.fee_receipts(company_id, mode_ref) where mode_ref is not null;

-- The last number used, per company and year. The prefix is fixed by the year's first receipt.
create table if not exists public.receipt_counters (
  company_id uuid not null references public.companies(id),
  period     text not null,
  prefix     text not null,
  last_seq   int  not null,
  primary key (company_id, period)
);

-- What each receipt paid for: one line per person per fee period
create table if not exists public.fee_payments (
  id            uuid primary key default gen_random_uuid(),
  company_id    uuid not null references public.companies(id),
  receipt_id    uuid not null references public.fee_receipts(id),
  profile_id    uuid not null references public.profiles(id),
  membership_id uuid not null references public.memberships(id),
  amount        numeric(10,2) not null check (amount > 0),
  created_at    timestamptz not null default now()
);
create index if not exists fee_payments_company    on public.fee_payments(company_id);
create index if not exists fee_payments_receipt    on public.fee_payments(receipt_id);
create index if not exists fee_payments_profile    on public.fee_payments(profile_id);
create index if not exists fee_payments_membership on public.fee_payments(membership_id);

-- ── 2. Small helpers ─────────────────────────────────────────────────────────────────────────────
-- Same zones as lib/staff-attendance.ts TIME_ZONE
create or replace function public.country_zone(p_country text)
returns text language sql immutable set search_path = public, pg_temp as $$
  select case p_country when 'AE' then 'Asia/Dubai' when 'US' then 'America/New_York' when 'CA' then 'America/Toronto'
              else 'Asia/Kolkata' end
$$;

-- The company's local date at a moment (12:30 am in India is already the next day, not yet in UTC)
create or replace function public.country_date(p_country text, p_at timestamptz)
returns date language sql stable set search_path = public, pg_temp as $$
  select (p_at at time zone public.country_zone(p_country))::date
$$;

-- The receipt year: India April to March ('26-27'), other countries January to December ('2027')
create or replace function public.receipt_period(p_country text, p_on date)
returns text language sql immutable set search_path = public, pg_temp as $$
  select case when coalesce(p_country, 'IN') = 'IN'
              then to_char(p_on - interval '3 months', 'YY') || '-' || to_char(p_on + interval '9 months', 'YY')
              else to_char(p_on, 'YYYY') end
$$;

create or replace function public.clean_payment_ref(p_ref text)
returns text language sql immutable set search_path = public, pg_temp as $$
  select nullif(upper(regexp_replace(coalesce(p_ref, ''), '\s', '', 'g')), '')
$$;

-- An amount from the screen: 0 or more, at most 2 decimals. Anything else is refused.
create or replace function public.payment_amount(p_value text)
returns numeric language plpgsql immutable set search_path = public, pg_temp as $$
begin
  if p_value is null or p_value !~ '^[0-9]{1,8}(\.[0-9]{1,2})?$' then raise exception 'Enter a valid amount'; end if;
  return p_value::numeric;
end $$;

create or replace function public.payment_date(p_value text)
returns date language plpgsql stable set search_path = public, pg_temp as $$
begin
  if p_value is null or p_value !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then raise exception 'Enter a valid date'; end if;
  begin
    return to_date(p_value, 'YYYY-MM-DD');
  exception when others then
    raise exception 'Enter a valid date';
  end;
end $$;

-- When today started for the caller's company (what a manager without money may still see)
create or replace function public.my_day_start()
returns timestamptz language sql stable security definer set search_path = public, pg_temp as $$
  select public.country_date(c.country, now())::timestamp at time zone public.country_zone(c.country)
    from public.companies c where c.id = public.get_my_company_id()
$$;

-- ── 3. Read rules. No insert / update / delete rule on purpose: writes only through the functions below ──────────
alter table public.fee_receipts     enable row level security;
alter table public.receipt_counters enable row level security;
alter table public.fee_payments     enable row level security;

do $$
declare
  t text;
begin
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'fee_receipts' and policyname = 'iso fee_receipts select') then
    create policy "iso fee_receipts select" on public.fee_receipts for select to authenticated
      using ((select public.get_my_role()) = 'super_admin'
        or ((select public.get_my_role()) in ('company_admin', 'partner')
            and company_id = (select public.get_my_company_id())
            and ((select public.staff_can('money'))
                 or (created_by = (select auth.uid()) and created_at >= (select public.my_day_start())))));
  end if;
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'fee_payments' and policyname = 'iso fee_payments select') then
    create policy "iso fee_payments select" on public.fee_payments for select to authenticated
      using ((select public.get_my_role()) = 'super_admin'
        or ((select public.get_my_role()) in ('company_admin', 'partner')
            and company_id = (select public.get_my_company_id())
            and ((select public.staff_can('money'))
                 or exists (select 1 from public.fee_receipts r
                             where r.id = fee_payments.receipt_id
                               and r.created_by = (select auth.uid())
                               and r.created_at >= (select public.my_day_start())))));
  end if;
  foreach t in array array['fee_receipts', 'fee_payments', 'receipt_counters'] loop
    if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = t and policyname = 'iso ' || t || ' active') then
      execute format('create policy %I on public.%I as restrictive for all to authenticated using ((select public.is_active_login())) with check ((select public.is_active_login()))',
        'iso ' || t || ' active', t);
    end if;
    if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = t and policyname = 'iso ' || t || ' fees') then
      execute format('create policy %I on public.%I as restrictive for all to authenticated using ((select public.my_fees_on())) with check ((select public.my_fees_on()))',
        'iso ' || t || ' fees', t);
    end if;
  end loop;
end $$;

revoke all on public.fee_receipts, public.fee_payments, public.receipt_counters from public, anon, authenticated;
grant select on public.fee_receipts, public.fee_payments to authenticated;
-- The server key (Delete person / Delete company, the public receipt page)
grant select, insert, update, delete on public.fee_receipts, public.fee_payments, public.receipt_counters to service_role;

-- ── 4. Columns a browser login may not set ───────────────────────────────────────────────────────
-- Runs as the caller on purpose: inside the functions below current_user is their owner, from a browser it is
-- 'authenticated'. Without this a manager with money could cancel a period by editing the row (only the owner may).
create or replace function public.protect_membership_payment_columns()
returns trigger language plpgsql set search_path = public, pg_temp as $$
begin
  if current_user not in ('authenticated', 'anon') then return new; end if;
  if tg_op = 'INSERT' then
    if new.cancelled_at is not null or new.cancelled_by is not null or new.cancel_reason is not null or new.request_id is not null then
      raise exception 'Not allowed';
    end if;
  elsif new.cancelled_at is distinct from old.cancelled_at or new.cancelled_by is distinct from old.cancelled_by
     or new.cancel_reason is distinct from old.cancel_reason or new.request_id is distinct from old.request_id then
    raise exception 'Periods are cancelled by voiding their receipt';
  end if;
  return new;
end $$;
do $$ begin
  if not exists (select 1 from pg_trigger where tgname = 'protect_membership_payment_columns' and tgrelid = 'public.memberships'::regclass) then
    create trigger protect_membership_payment_columns before insert or update on public.memberships
      for each row execute function public.protect_membership_payment_columns();
  end if;
end $$;

-- The owner may also change the receipt prefix and address; the prefix not once this year has a receipt
create or replace function public.protect_company_columns()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then return new; end if;                 -- server-side API routes
  if public.get_my_role() = 'super_admin' then return new; end if;
  -- everyone else may only change the logo / banner and the receipt settings (updated_at ignored in case another trigger sets it)
  if (to_jsonb(new) - 'logo_url' - 'banner_url' - 'receipt_prefix' - 'receipt_address' - 'updated_at')
     is distinct from (to_jsonb(old) - 'logo_url' - 'banner_url' - 'receipt_prefix' - 'receipt_address' - 'updated_at') then
    raise exception 'Only CoachBoard can change these gym settings';
  end if;
  if new.receipt_prefix is distinct from old.receipt_prefix
     and exists (select 1 from public.receipt_counters rc
                  where rc.company_id = new.id
                    and rc.period = public.receipt_period(new.country, public.country_date(new.country, now()))) then
    raise exception 'The receipt prefix can be changed after this year''s receipts end';
  end if;
  return new;
end $$;

-- ── 5. Membership status skips cancelled periods (same bodies otherwise, same columns returned) ──────────────────
create or replace function public.gym_membership_status()
returns table (id uuid, profile_id uuid, plan_type text, start_date date, end_date date, currency text, created_at timestamptz)
language sql stable security definer set search_path = public as $$
  select m.id, m.profile_id, m.plan_type, m.start_date, m.end_date, m.currency, m.created_at
  from public.memberships m
  where public.get_my_role() in ('company_admin', 'partner')
    and m.company_id = public.get_my_company_id()
    and public.my_fees_on()
    and m.cancelled_at is null
  order by m.start_date desc, m.created_at desc
$$;

create or replace function public.pt_membership_status()
returns table (profile_id uuid, plan_type text, start_date date, end_date date)
language sql stable security definer set search_path = public as $$
  select distinct on (m.profile_id) m.profile_id, m.plan_type, m.start_date, m.end_date
  from public.memberships m
  join public.profiles p on p.id = m.profile_id
  where public.get_my_role() in ('coach', 'company_admin', 'partner')
    and m.company_id = public.get_my_company_id()
    and p.company_id = public.get_my_company_id()
    and p.role = 'client' and p.client_type = 'pt'
    and m.cancelled_at is null
  order by m.profile_id, m.start_date desc, m.created_at desc
$$;

create or replace function public.extend_membership_end(p_membership_id uuid, p_end_date date)
returns boolean language plpgsql security definer set search_path = public as $$
declare
  v_old date;
begin
  if coalesce(public.get_my_role(), '') not in ('company_admin', 'partner') or not public.staff_can('members')
     or not public.my_fees_on() then
    raise exception 'Not allowed';
  end if;
  select end_date into v_old from public.memberships
   where id = p_membership_id and company_id = public.get_my_company_id() and cancelled_at is null;
  if not found then raise exception 'Membership not found'; end if;
  if p_end_date is null or p_end_date < v_old then raise exception 'The new end date must be later'; end if;
  update public.memberships set end_date = p_end_date where id = p_membership_id;
  return true;
end $$;

-- ── 6. record_payment: the only way to save a payment ────────────────────────────────────────────
-- payload = {
--   "request_id": uuid, made when the Paid sheet opens (required),
--   "paid_on": "2027-01-04" (default: today in the company's country; never later),
--   "mode": "upi" | "cash" | "card" | "bank" | "cheque" | "other" (required when something is paid),
--   "mode_ref": text, optional,   "payer_name", "payer_phone": optional (default: the parent, else the first person),
--   "company_id": super admin only,
--   "lines": 1 to 20 of
--     new period:      { "profile_id", "plan_type", "start_date", "end_date", "price", "paying", "currency"? }
--     existing period: { "membership_id", "paying" }        (a balance: also needs the money switch)
-- }
-- "paying" 0 on every line = Not paid yet: the periods are saved, no receipt.
-- Returns { ok, repeated, receipt_id, receipt_no, share_token, voided, membership_ids }. Any problem = an error, nothing saved.
create or replace function public.record_payment(payload jsonb)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_uid       uuid := auth.uid();
  v_role      text := public.get_my_role();
  v_company   uuid;
  v_co        record;
  v_request   uuid;
  v_today     date;
  v_paid_on   date;
  v_mode      text;
  v_ref       text;
  v_line      jsonb;
  v_items     jsonb := '[]'::jsonb;
  v_balances  uuid[];
  v_person    uuid;
  v_first     uuid;
  v_m         record;
  v_due       numeric;
  v_price     numeric;
  v_paying    numeric;
  v_plan      text;
  v_start     date;
  v_end       date;
  v_line_cur  text;
  v_currency  text;
  v_total     numeric := 0;
  v_name      text;
  v_phone     text;
  v_period    text;
  v_prefix    text;
  v_seq       int;
  v_receipt   record;
  v_receipt_id uuid;
  v_receipt_no text;
  v_token     text;
  v_mid       uuid;
  v_mids      uuid[] := '{}';
begin
  -- Who is asking
  if v_uid is null or coalesce(v_role, '') not in ('super_admin', 'company_admin', 'partner')
     or not public.is_active_login() or not public.staff_can('members') or not public.my_fees_on() then
    raise exception 'Not allowed';
  end if;
  if payload is null or jsonb_typeof(payload) <> 'object' then raise exception 'Nothing to save'; end if;
  v_company := case when v_role = 'super_admin' then (payload->>'company_id')::uuid else public.get_my_company_id() end;
  select c.id, c.country, coalesce(c.currency, 'INR') as currency, c.allowed_currencies, c.receipt_prefix, c.slug, c.name
    into v_co from public.companies c where c.id = v_company;
  if v_company is null or v_co.id is null then raise exception 'Company not found'; end if;

  v_request := (payload->>'request_id')::uuid;
  if v_request is null then raise exception 'request_id is missing'; end if;

  -- The same save sent twice (a dropped connection, a double tap): give back the first one. One at a time per request.
  perform pg_advisory_xact_lock(hashtextextended(v_company::text || v_request::text, 0));
  select r.id, r.receipt_no, r.share_token, r.voided_at, r.created_by into v_receipt
    from public.fee_receipts r where r.company_id = v_company and r.request_id = v_request;
  if found then
    if v_receipt.created_by is distinct from v_uid and not public.staff_can('money') then raise exception 'Not allowed'; end if;
    select coalesce(array_agg(x.mid), '{}') into v_mids from (
      select fp.membership_id as mid from public.fee_payments fp where fp.receipt_id = v_receipt.id
      union
      select m.id from public.memberships m where m.company_id = v_company and m.request_id = v_request
    ) x;
    return jsonb_build_object('ok', true, 'repeated', true, 'receipt_id', v_receipt.id, 'receipt_no', v_receipt.receipt_no,
      'share_token', v_receipt.share_token, 'voided', v_receipt.voided_at is not null, 'membership_ids', to_jsonb(v_mids));
  end if;
  select coalesce(array_agg(m.id), '{}') into v_mids
    from public.memberships m where m.company_id = v_company and m.request_id = v_request;
  if cardinality(v_mids) > 0 then
    return jsonb_build_object('ok', true, 'repeated', true, 'receipt_id', null, 'receipt_no', null,
      'share_token', null, 'voided', false, 'membership_ids', to_jsonb(v_mids));
  end if;

  -- The payment itself
  v_today := public.country_date(v_co.country, now());
  v_paid_on := case when nullif(payload->>'paid_on', '') is null then v_today else public.payment_date(payload->>'paid_on') end;
  if v_paid_on > v_today then raise exception 'The payment date can''t be in the future'; end if;
  if jsonb_typeof(payload->'lines') is distinct from 'array' then raise exception 'Nothing to save'; end if;
  if jsonb_array_length(payload->'lines') not between 1 and 20 then raise exception 'Save between 1 and 20 lines'; end if;

  -- Balances: lock the periods first (always in the same order), so two people can't both pay the same balance
  select array_agg((l->>'membership_id')::uuid) into v_balances
    from jsonb_array_elements(payload->'lines') as t(l) where nullif(l->>'membership_id', '') is not null;
  if v_balances is not null then
    if not public.staff_can('money') then raise exception 'Not allowed'; end if;
    if cardinality(v_balances) <> (select count(distinct u.b) from unnest(v_balances) as u(b)) then
      raise exception 'The same period is on this payment twice';
    end if;
    perform 1 from public.memberships m
      where m.id = any(v_balances) and m.company_id = v_company order by m.id for update;
  end if;

  -- Check every line before anything is saved
  for v_line in select t.l from jsonb_array_elements(payload->'lines') as t(l) loop
    v_paying := public.payment_amount(v_line->>'paying');
    if nullif(v_line->>'membership_id', '') is not null then
      select m.id, m.profile_id, m.amount_paid::numeric as price, m.currency, m.cancelled_at into v_m
        from public.memberships m
        join public.profiles p on p.id = m.profile_id and p.company_id = v_company
       where m.id = (v_line->>'membership_id')::uuid and m.company_id = v_company;
      if not found then raise exception 'Fee period not found'; end if;
      if v_m.cancelled_at is not null then raise exception 'This fee period was cancelled'; end if;
      if v_paying <= 0 then raise exception 'Enter an amount above 0'; end if;
      select coalesce(v_m.price, 0) - coalesce(sum(fp.amount), 0) into v_due
        from public.fee_payments fp join public.fee_receipts r on r.id = fp.receipt_id
       where fp.membership_id = v_m.id and r.voided_at is null;
      if v_paying > v_due then raise exception 'This is more than what is due'; end if;
      v_person := v_m.profile_id;
      v_line_cur := v_m.currency;
      v_items := v_items || jsonb_build_object('membership_id', v_m.id, 'profile_id', v_person, 'paying', v_paying);
    else
      v_person := (v_line->>'profile_id')::uuid;
      if v_person is null or not exists (select 1 from public.profiles p
           where p.id = v_person and p.company_id = v_company and p.role = 'client') then
        raise exception 'Person not found';
      end if;
      v_plan  := btrim(coalesce(v_line->>'plan_type', ''));
      if char_length(v_plan) not between 1 and 40 then raise exception 'Pick a plan'; end if;
      v_start := public.payment_date(v_line->>'start_date');
      v_end   := public.payment_date(v_line->>'end_date');
      if v_end < v_start then raise exception 'The end date is before the start date'; end if;
      v_price := public.payment_amount(v_line->>'price');
      if v_paying > v_price then raise exception 'This is more than what is due'; end if;
      v_line_cur := coalesce(nullif(v_line->>'currency', ''), v_co.currency);
      if not (v_line_cur = v_co.currency or v_line_cur = any(coalesce(v_co.allowed_currencies, '{}'))) then
        raise exception 'This currency is not set up for this company';
      end if;
      v_items := v_items || jsonb_build_object('profile_id', v_person, 'plan_type', v_plan, 'start_date', v_start,
        'end_date', v_end, 'price', v_price, 'paying', v_paying);
    end if;
    if v_currency is not null and v_currency is distinct from v_line_cur then
      raise exception 'One receipt can''t mix currencies';
    end if;
    v_currency := v_line_cur;
    v_first := coalesce(v_first, v_person);
    v_total := v_total + v_paying;
  end loop;
  if v_total > 99999999.99 then raise exception 'Enter a valid amount'; end if;

  -- The receipt (none when nothing was paid)
  if v_total > 0 then
    v_mode := lower(coalesce(payload->>'mode', ''));
    if v_mode not in ('cash', 'upi', 'card', 'bank', 'cheque', 'other') then raise exception 'Pick how it was paid'; end if;
    v_ref := case when v_mode = 'cash' then null else public.clean_payment_ref(payload->>'mode_ref') end;
    if char_length(v_ref) > 60 then raise exception 'The reference is too long'; end if;

    select case when nullif(btrim(p.guardian_phone), '') is not null then coalesce(nullif(btrim(p.guardian_name), ''), p.full_name) else p.full_name end,
           coalesce(nullif(btrim(p.guardian_phone), ''), p.phone)
      into v_name, v_phone from public.profiles p where p.id = v_first;
    v_name  := left(coalesce(nullif(btrim(payload->>'payer_name'), ''), v_name), 120);
    v_phone := left(coalesce(nullif(btrim(payload->>'payer_phone'), ''), v_phone), 20);

    -- Next number: the counter row stays locked until this save ends, so no two receipts share one and none is skipped
    v_period := public.receipt_period(v_co.country, v_paid_on);
    v_prefix := coalesce(v_co.receipt_prefix,
      nullif(left(upper(regexp_replace(coalesce(v_co.slug, v_co.name, ''), '[^A-Za-z0-9]', '', 'g')), 12), ''), 'CB');
    insert into public.receipt_counters as rc (company_id, period, prefix, last_seq)
      values (v_company, v_period, v_prefix, 1)
      on conflict (company_id, period) do update set last_seq = rc.last_seq + 1
      returning rc.last_seq, rc.prefix into v_seq, v_prefix;
    v_receipt_no := v_prefix || '/' || v_period || '/' || lpad(v_seq::text, greatest(4, length(v_seq::text)), '0');

    -- 24 random characters for the public link: 18 bytes out of two random uuids, safe in a web address
    v_token := translate(encode(substring(sha256(uuid_send(gen_random_uuid()) || uuid_send(gen_random_uuid())) from 1 for 18), 'base64'), '+/', '-_');

    insert into public.fee_receipts (company_id, receipt_no, period, seq, issued_on, payer_name, payer_phone, mode, mode_ref,
                                     total, currency, collected_by, share_token, request_id, created_by)
      values (v_company, v_receipt_no, v_period, v_seq, v_paid_on, v_name, v_phone, v_mode, v_ref,
              v_total, v_currency, v_uid, v_token, v_request, v_uid)
      returning id into v_receipt_id;
  end if;

  -- The periods and the payment lines
  for v_line in select t.l from jsonb_array_elements(v_items) as t(l) loop
    v_mid := (v_line->>'membership_id')::uuid;
    if v_mid is null then
      insert into public.memberships (profile_id, company_id, plan_type, amount_paid, start_date, end_date, currency, request_id)
        values ((v_line->>'profile_id')::uuid, v_company, v_line->>'plan_type', (v_line->>'price')::numeric,
                (v_line->>'start_date')::date, (v_line->>'end_date')::date, v_currency, v_request)
        returning id into v_mid;
    end if;
    v_mids := v_mids || v_mid;
    if (v_line->>'paying')::numeric > 0 then
      insert into public.fee_payments (company_id, receipt_id, profile_id, membership_id, amount)
        values (v_company, v_receipt_id, (v_line->>'profile_id')::uuid, v_mid, (v_line->>'paying')::numeric);
    end if;
  end loop;

  return jsonb_build_object('ok', true, 'repeated', false, 'receipt_id', v_receipt_id, 'receipt_no', v_receipt_no,
    'share_token', v_token, 'voided', false, 'membership_ids', to_jsonb(v_mids));
end $$;

-- ── 7. check_payment_ref: was this reference used before? Number and date only, never amounts or names ───────────
create or replace function public.check_payment_ref(p_ref text, p_company_id uuid default null)
returns table (receipt_no text, issued_on date)
language sql stable security definer set search_path = public, pg_temp as $$
  select r.receipt_no, r.issued_on
    from public.fee_receipts r
   where public.get_my_role() in ('super_admin', 'company_admin', 'partner')
     and public.is_active_login() and public.my_fees_on() and public.staff_can('members')
     and r.company_id = case when public.get_my_role() = 'super_admin' then p_company_id else public.get_my_company_id() end
     and r.mode_ref = public.clean_payment_ref(p_ref)
     and r.voided_at is null and r.receipt_no is not null
   order by r.created_at desc
   limit 1
$$;

-- ── 8. void_receipt: owner and super admin only ──────────────────────────────────────────────────
-- p_cancel_period also cancels the periods this receipt created, if no other valid payment is on them.
-- Returns { ok, repeated, cancelled: [membership ids] }
create or replace function public.void_receipt(p_receipt_id uuid, p_reason text, p_cancel_period boolean default false)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_uid       uuid := auth.uid();
  v_role      text := public.get_my_role();
  v_reason    text := btrim(coalesce(p_reason, ''));
  v_receipt   record;
  v_cancelled uuid[] := '{}';
begin
  if v_uid is null or coalesce(v_role, '') not in ('super_admin', 'company_admin')
     or not public.is_active_login() or not public.my_fees_on() then
    raise exception 'Not allowed';
  end if;
  select r.id, r.receipt_no, r.legacy, r.request_id, r.voided_at into v_receipt
    from public.fee_receipts r
   where r.id = p_receipt_id and (v_role = 'super_admin' or r.company_id = public.get_my_company_id())
     for update;
  if not found then raise exception 'Receipt not found'; end if;
  if v_receipt.voided_at is not null then
    return jsonb_build_object('ok', true, 'repeated', true, 'cancelled', '[]'::jsonb);
  end if;
  if char_length(v_reason) not between 1 and 200 then raise exception 'Enter a reason (up to 200 characters)'; end if;

  -- Lock its periods in the same order as record_payment, so a balance can't be paid while this runs
  perform 1 from public.memberships m
    where m.id in (select fp.membership_id from public.fee_payments fp where fp.receipt_id = v_receipt.id)
    order by m.id for update;

  update public.fee_receipts set voided_at = now(), voided_by = v_uid, void_reason = v_reason where id = v_receipt.id;

  if coalesce(p_cancel_period, false) then
    -- The reason stays on the receipt: a member can read their own periods, not receipts
    with gone as (
      update public.memberships m
         set cancelled_at = now(), cancelled_by = v_uid, cancel_reason = 'Receipt ' || coalesce(v_receipt.receipt_no, '(before receipts)') || ' voided'
       where m.id in (select fp.membership_id from public.fee_payments fp where fp.receipt_id = v_receipt.id)
         and m.cancelled_at is null
         and (v_receipt.legacy or m.request_id = v_receipt.request_id)
         and not exists (select 1 from public.fee_payments fp join public.fee_receipts r on r.id = fp.receipt_id
                          where fp.membership_id = m.id and r.voided_at is null)
      returning m.id
    )
    select coalesce(array_agg(gone.id), '{}') into v_cancelled from gone;
  end if;
  return jsonb_build_object('ok', true, 'repeated', false, 'cancelled', to_jsonb(v_cancelled));
end $$;

-- ── 9. payments_backfill: payments from before receipts (SQL Editor only) ────────────────────────
-- Every membership entered before p_cutoff with an amount gets one legacy receipt (no number, mode not_recorded, dated
-- the period's start) and one payment line. Legacy receipts whose membership was corrected since are brought in line
-- (amount and date; corrected to 0 = the legacy receipt is voided).
-- Left alone: periods saved through record_payment (so Not paid yet is never marked paid), cancelled ones, and any
-- with a real receipt or a legacy receipt the owner voided.
-- p_apply false (the default) = dry run: it does the real work, adds up the result, then undoes all of it.
-- p_apply true refuses to save anything unless every company, currency and month matches exactly.
create or replace function public.payments_backfill(p_cutoff timestamptz, p_apply boolean default false)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
  c_zero   constant text := 'Amount corrected to 0 before receipts started';
  v_scope  uuid[];
  v_bad    uuid[];
  v_row    record;
  v_id     uuid;
  v_want   numeric;
  v_added  int := 0;
  v_fixed  jsonb := '[]'::jsonb;
  v_months jsonb;
  v_bads   jsonb;
  v_off    int;
  v_uneven int;
  v_fees   int;
  v_before numeric;
  v_after  numeric;
begin
  if p_cutoff is null or p_cutoff > now() then raise exception 'Give a cutoff time that is not in the future'; end if;

  begin  -- everything in this block is undone at its end in a dry run
    -- No fee may change while the totals are compared
    lock table public.memberships in share row exclusive mode;

    select coalesce(array_agg(m.id), '{}') into v_scope from public.memberships m
     where coalesce(m.created_at, p_cutoff - interval '1 day') < p_cutoff
       and m.request_id is null and m.cancelled_at is null
       and not exists (select 1 from public.fee_payments fp join public.fee_receipts r on r.id = fp.receipt_id
                        where fp.membership_id = m.id and (not r.legacy or r.voided_by is not null));

    -- Rows that can't become a receipt: listed, never guessed
    select coalesce(array_agg(m.id), '{}') into v_bad from public.memberships m
     where m.id = any(v_scope) and coalesce(m.amount_paid, 0) <> 0
       and (m.start_date is null or m.amount_paid < 0 or m.amount_paid::numeric <> round(m.amount_paid::numeric, 2)
            or m.amount_paid > 99999999.99
            or not exists (select 1 from public.companies c where c.id = m.company_id)
            or not exists (select 1 from public.profiles p where p.id = m.profile_id and p.company_id = m.company_id));

    -- Add the missing ones
    for v_row in
      select m.id, m.company_id, m.profile_id, m.amount_paid::numeric as amount, m.currency, m.start_date
        from public.memberships m
       where m.id = any(v_scope) and not (m.id = any(v_bad)) and m.amount_paid > 0
         and not exists (select 1 from public.fee_payments fp where fp.membership_id = m.id)
    loop
      insert into public.fee_receipts (company_id, issued_on, mode, total, currency, legacy)
        values (v_row.company_id, v_row.start_date, 'not_recorded', v_row.amount, v_row.currency, true)
        returning id into v_id;
      insert into public.fee_payments (company_id, receipt_id, profile_id, membership_id, amount)
        values (v_row.company_id, v_id, v_row.profile_id, v_row.id, v_row.amount);
      v_added := v_added + 1;
    end loop;

    -- Corrected in the old app since the last run
    for v_row in
      select r.id as receipt_id, r.total, r.issued_on, r.voided_at, fp.id as line_id, fp.amount as line_amount,
             m.id as membership_id, coalesce(m.amount_paid, 0)::numeric as amount, m.start_date, m.currency, c.name as company
        from public.memberships m
        join public.fee_payments fp on fp.membership_id = m.id
        join public.fee_receipts r on r.id = fp.receipt_id and r.legacy
        join public.companies c on c.id = m.company_id
       where m.id = any(v_scope) and not (m.id = any(v_bad))
    loop
      v_want := v_row.amount;
      if v_want = 0 then
        if v_row.voided_at is not null then continue; end if;
        update public.fee_receipts set voided_at = now(), void_reason = c_zero where id = v_row.receipt_id;
      elsif v_row.voided_at is not null or v_row.total <> v_want or v_row.line_amount <> v_want or v_row.issued_on <> v_row.start_date then
        update public.fee_receipts set total = v_want, issued_on = v_row.start_date, voided_at = null, void_reason = null where id = v_row.receipt_id;
        update public.fee_payments set amount = v_want where id = v_row.line_id;
      else
        continue;
      end if;
      v_fixed := v_fixed || jsonb_build_object('section', '3 corrected', 'company', v_row.company, 'currency', v_row.currency,
        'month', to_char(v_row.start_date, 'YYYY-MM'), 'fees', 1, 'before_total', v_want, 'after_total', v_want, 'difference', 0,
        'note', 'membership ' || v_row.membership_id || ': receipt was ' || v_row.total || ' on ' || v_row.issued_on);
    end loop;

    -- Revenue per company, currency and month: before = memberships by start date (as the app adds it up today),
    -- after = what the receipts say, by receipt date
    with before_rows as (
      select m.company_id, m.currency, coalesce(to_char(m.start_date, 'YYYY-MM'), 'no date') as month,
             m.amount_paid::numeric as amount, p.archived_at is not null as archived
        from public.memberships m left join public.profiles p on p.id = m.profile_id
       where m.id = any(v_scope) and coalesce(m.amount_paid, 0) <> 0
    ), after_rows as (
      select r.company_id, r.currency, to_char(r.issued_on, 'YYYY-MM') as month, r.total as amount
        from public.fee_receipts r
       where r.voided_at is null
         and exists (select 1 from public.fee_payments fp where fp.receipt_id = r.id and fp.membership_id = any(v_scope))
    ), both_rows as (
      select b.company_id, b.currency, b.month, 1 as fees, 0 as receipts, b.amount as before_amount, 0::numeric as after_amount,
             case when b.archived then b.amount else 0 end as archived_amount from before_rows b
      union all
      select a.company_id, a.currency, a.month, 0, 1, 0, a.amount, 0 from after_rows a
    ), months as (
      select c.name as company, x.currency, x.month, sum(x.fees) as fees, sum(x.receipts) as receipts,
             sum(x.before_amount) as before_total, sum(x.after_amount) as after_total, sum(x.archived_amount) as archived_total
        from both_rows x left join public.companies c on c.id = x.company_id
       group by x.company_id, c.name, x.currency, x.month
    )
    select coalesce(jsonb_agg(jsonb_build_object('section', '4 month', 'company', t.company, 'currency', t.currency, 'month', t.month,
             'fees', t.fees, 'before_total', t.before_total, 'after_total', t.after_total, 'difference', t.after_total - t.before_total,
             'note', t.receipts || ' receipts' || case when t.archived_total <> 0 then ', ' || t.archived_total || ' from archived people' else '' end)
             order by t.company, t.currency, t.month), '[]'::jsonb),
           count(*) filter (where t.after_total <> t.before_total or t.fees <> t.receipts),
           coalesce(sum(t.fees), 0), coalesce(sum(t.before_total), 0), coalesce(sum(t.after_total), 0)
      into v_months, v_off, v_fees, v_before, v_after from months t;

    -- Every legacy receipt has exactly one line, for its whole amount
    select count(*) into v_uneven from public.fee_receipts r
     where r.legacy and r.voided_at is null
       and ((select count(*) from public.fee_payments fp where fp.receipt_id = r.id) <> 1
            or (select coalesce(sum(fp.amount), 0) from public.fee_payments fp where fp.receipt_id = r.id) <> r.total);

    select coalesce(jsonb_agg(jsonb_build_object('section', '2 problem', 'company', c.name, 'currency', m.currency,
             'month', coalesce(to_char(m.start_date, 'YYYY-MM'), 'no date'), 'fees', 1, 'before_total', m.amount_paid, 'after_total', 0,
             'difference', -m.amount_paid, 'note', 'membership ' || m.id || ' can''t be turned into a receipt') order by c.name), '[]'::jsonb)
      into v_bads from public.memberships m left join public.companies c on c.id = m.company_id where m.id = any(v_bad);

    if p_apply and (v_off > 0 or v_uneven > 0 or cardinality(v_bad) > 0) then
      raise exception 'Nothing was saved: % months don''t match, % receipts are uneven, % fees can''t be converted. Do the dry run to see them.',
        v_off, v_uneven, cardinality(v_bad);
    end if;
    if not p_apply then raise exception using errcode = 'PBDRY', message = 'dry run'; end if;
  exception when sqlstate 'PBDRY' then
    null;  -- undone; the totals above are kept
  end;

  return jsonb_build_array(jsonb_build_object('section', '1 result', 'company', 'ALL', 'currency', '', 'month', '', 'fees', v_fees,
      'before_total', v_before, 'after_total', v_after, 'difference', v_after - v_before,
      'note', case when p_apply then 'SAVED: ' else 'DRY RUN, nothing saved: ' end || v_added || ' receipts added, '
        || jsonb_array_length(v_fixed) || ' corrected, ' || cardinality(v_bad) || ' problems, ' || v_off || ' months don''t match, '
        || v_uneven || ' uneven'))
    || v_bads || v_fixed || v_months;
end $$;

-- ── 10. Who may call what. Supabase gives new functions to every login by itself, so each one is taken back by name ──
revoke all on function public.country_zone(text), public.country_date(text, timestamptz), public.receipt_period(text, date),
  public.clean_payment_ref(text), public.payment_amount(text), public.payment_date(text), public.my_day_start(),
  public.protect_membership_payment_columns(), public.protect_company_columns(),
  public.record_payment(jsonb), public.check_payment_ref(text, uuid), public.void_receipt(uuid, text, boolean),
  public.gym_membership_status(), public.pt_membership_status(), public.extend_membership_end(uuid, date)
  from public, anon, authenticated;
grant execute on function public.record_payment(jsonb), public.check_payment_ref(text, uuid), public.void_receipt(uuid, text, boolean),
  public.my_day_start(),   -- used by the read rules
  public.gym_membership_status(), public.pt_membership_status(), public.extend_membership_end(uuid, date)
  to authenticated;
revoke all on function public.payments_backfill(timestamptz, boolean) from public, anon, authenticated, service_role;

commit;

-- ---------------------------------------------------------------------------------------------
-- Checks after Step 1 (read-only). Run one at a time: the SQL Editor shows only the last result.
-- ---------------------------------------------------------------------------------------------
-- A. Expect 26-27 | 27-28 | 2026 | 2027-01-05 | 2027-01-04 | T123AB | 26-27
-- select public.receipt_period('IN', '2027-03-31') as mar_31, public.receipt_period('IN', '2027-04-01') as apr_1,
--        public.receipt_period('AE', '2026-12-31') as uae, public.country_date('IN', '2027-01-04 19:00+00') as ist_1230am,
--        public.country_date('US', '2027-01-05 04:00+00') as us_11pm, public.clean_payment_ref(' t123 ab ') as ref,
--        public.receipt_period('IN', '2027-01-01') as jan;
-- B. Expect 8 rows: select + active + fees for fee_receipts and fee_payments, active + fees for receipt_counters
-- select tablename, policyname, permissive, cmd from pg_policies
--  where tablename in ('fee_receipts', 'fee_payments', 'receipt_counters') order by 1, 2;
-- C. Expect 2 rows, both SELECT, on fee_payments and fee_receipts
-- select table_name, grantee, privilege_type from information_schema.role_table_grants
--  where table_schema = 'public' and table_name in ('fee_receipts', 'fee_payments', 'receipt_counters')
--    and grantee in ('anon', 'authenticated') order by 1;
-- D. Expect 4 rows; anon false on all; authenticated false only on payments_backfill
-- select proname, has_function_privilege('anon', oid, 'execute') as anon, has_function_privilege('authenticated', oid, 'execute') as authenticated
--   from pg_proc where pronamespace = 'public'::regnamespace
--    and proname in ('record_payment', 'check_payment_ref', 'void_receipt', 'payments_backfill') order by 1;

-- ---------------------------------------------------------------------------------------------
-- Step 2 — backfill, DRY RUN. Saves nothing. Send the result to Claude before Step 3.
-- First row: "0 problems, 0 months don't match, 0 uneven", difference 0. Then one row per company, currency and month.
-- At the 22 Dec counts: dev 507 fees, 9,53,500; Mumbai 21 fees, 2,04,000 (more if fees were added since).
-- ---------------------------------------------------------------------------------------------
-- select * from jsonb_to_recordset(public.payments_backfill(now()))
--   as t(section text, company text, currency text, month text, fees int, before_total numeric, after_total numeric, difference numeric, note text)
--  order by section, company, currency, month;

-- ---------------------------------------------------------------------------------------------
-- Step 3 — backfill, SAVE. Only after the dry run is right. It refuses to save if anything doesn't match.
-- Mumbai: run 1 before the app deploy, as below. Run 2 straight after the PR 2 deploy, with the deploy time in place of
-- now(), e.g. '2027-01-05 21:30+05:30' (dry run first). Don't run it again later: by then a changed price is a change
-- of what is due, not a correction.
-- ---------------------------------------------------------------------------------------------
-- select * from jsonb_to_recordset(public.payments_backfill(now(), true))
--   as t(section text, company text, currency text, month text, fees int, before_total numeric, after_total numeric, difference numeric, note text)
--  order by section, company, currency, month;

-- Run in: dev (nnxrmaiinbmxfwzefbwx) 23 Dec 2026, Steps 1 to 3 (522 receipts, 9,71,500, difference 0; dry run again: 0 added, 0 corrected).
-- Mumbai (nptxjfvkqjuekgkspemu) 26 Dec 2026, Steps 1 to 3 (21 receipts, 2,04,000, difference 0; dry run again: 0 added, 0 corrected).
-- Mumbai 28 Dec 2026, after the app deploy (10:26 IST): dry run with cutoff 10:27 = 21 fees, 2,04,000, 0 to add, 0 corrected, so Step 3 wasn't needed again.
