-- 1. Run in: **Dev** — project nnxrmaiinbmxfwzefbwx
--    https://supabase.com/dashboard/project/nnxrmaiinbmxfwzefbwx/sql/new
-- 2. After testing on the dev link, run in: **Mumbai (prod)** — project nptxjfvkqjuekgkspemu
--    https://supabase.com/dashboard/project/nptxjfvkqjuekgkspemu/sql/new
-- Check the project ref in the address bar before running.
--
-- 13 Dec 2026 — Plans and tiers (Solo Basic / Pro, School S / M / L), fees switch, Collections switch.
-- Task: claude/coachboard-plans-tiers-dec13.md (v2). Decided 13 Dec (Anand): the new catalogue is called
-- plan_catalogue (the 7 Dec #122 table `plans` + `dojo_subscriptions` stay exactly as they are) and money is
-- integer paise, like #122.
--
-- What it does (additive only — no DROP, no DELETE, no TRUNCATE; CLAUDE.md Rule #1):
--   * companies.fees_enabled (default true = nothing changes) and companies.collections_enabled (default false).
--   * my_fees_on() / my_collections_on(): the caller's company switches (super admin always true).
--   * restrictive rule "iso memberships fees": with fees off, memberships give nothing to anyone but super admin.
--     The money build's tables (fee_receipts, cash_handovers, …) add the same rule when they are created;
--     cash_handovers and the cross-staff fee_receipts reads also need my_collections_on().
--   * gym_membership_status() / extend_membership_end() (manager without money) also give nothing with fees off
--     (same bodies as 20261208120000_manager_permissions.sql plus the fees check). pt_membership_status() (coaches)
--     is unchanged; the coach screens drop it with fees off.
--   * plan_catalogue: the plans (features + limits + price in paise), edited in Super Admin.
--   * company_plans: a company's plan over time; one open row (ends_on null) per company; never deleted.
--   * apply_company_plan(…): super admin only, all at once: closes the open row, opens a new one and copies the
--     plan's switches / limits onto companies. The app reads the companies columns, never the catalogue.
--   * Seed: solo_basic, solo_pro, school_s, school_m, school_l, legacy.
--   * Backfill: every company without an open row gets plan legacy (note "Backfilled 13 Dec").
--     NO switch or limit is touched.

-- ---------------------------------------------------------------------------------------------
-- Step 0 — dry run (read-only). Paste the counts back before running Step 1.
-- ---------------------------------------------------------------------------------------------
-- select count(*) as companies from public.companies;                                   -- rows the backfill adds
-- select to_regclass('public.plan_catalogue') as catalogue, to_regclass('public.company_plans') as company_plans;  -- both null
-- select column_name from information_schema.columns
--  where table_schema = 'public' and table_name = 'companies' and column_name in ('fees_enabled', 'collections_enabled');  -- 0 rows
-- Before / after export of the switches (compare after Step 1: must be identical):
-- select id, name, client_limit, pt_limit, partner_limit, branch_limit, grading_enabled, membership_reports_enabled,
--        sensei_logins_enabled, owner_branches_enabled, client_module_enabled from public.companies order by name;

-- ---------------------------------------------------------------------------------------------
-- Step 1 — the change
-- ---------------------------------------------------------------------------------------------
begin;

-- ── 1. Switches ──────────────────────────────────────────────────────────────────────────────────
alter table public.companies add column if not exists fees_enabled        boolean not null default true;
alter table public.companies add column if not exists collections_enabled boolean not null default false;
comment on column public.companies.fees_enabled is 'Off = no fees anywhere (Solo Basic). Hidden, never deleted. lib/features.ts';
comment on column public.companies.collections_enabled is 'Collections / cash with staff (schools). Needs fees_enabled. lib/features.ts';

create or replace function public.my_fees_on()
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(public.get_my_role() = 'super_admin', false)
      or coalesce((select c.fees_enabled from public.companies c where c.id = public.get_my_company_id()), true)
$$;
revoke all on function public.my_fees_on() from public, anon;
grant execute on function public.my_fees_on() to authenticated;

create or replace function public.my_collections_on()
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(public.get_my_role() = 'super_admin', false)
      or coalesce((select c.fees_enabled and c.collections_enabled from public.companies c
                    where c.id = public.get_my_company_id()), false)
$$;
revoke all on function public.my_collections_on() from public, anon;
grant execute on function public.my_collections_on() to authenticated;

-- Fees off = memberships give nothing (read, add, edit) to the gym's logins. Restrictive, so it is ANDed with the
-- four iso memberships rules and the manager money rules. Server routes (server key) are not affected.
do $$ begin
  create policy "iso memberships fees" on public.memberships as restrictive for all to authenticated
    using ((select public.my_fees_on())) with check ((select public.my_fees_on()));
exception when duplicate_object then null; end $$;

-- The two manager functions (20261208120000_manager_permissions.sql, same bodies) also give nothing with fees off.
-- pt_membership_status() (coaches: plan + dates, no amounts) is left as it is; the coach screens skip it with fees off.
create or replace function public.gym_membership_status()
returns table (id uuid, profile_id uuid, plan_type text, start_date date, end_date date, currency text, created_at timestamptz)
language sql stable security definer set search_path = public as $$
  select m.id, m.profile_id, m.plan_type, m.start_date, m.end_date, m.currency, m.created_at
  from public.memberships m
  where public.get_my_role() in ('company_admin', 'partner')
    and m.company_id = public.get_my_company_id()
    and public.my_fees_on()
  order by m.start_date desc, m.created_at desc
$$;
revoke all on function public.gym_membership_status() from public, anon;
grant execute on function public.gym_membership_status() to authenticated;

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
   where id = p_membership_id and company_id = public.get_my_company_id();
  if not found then raise exception 'Membership not found'; end if;
  if p_end_date is null or p_end_date < v_old then raise exception 'The new end date must be later'; end if;
  update public.memberships set end_date = p_end_date where id = p_membership_id;
  return true;
end $$;
revoke all on function public.extend_membership_end(uuid, date) from public, anon;
grant execute on function public.extend_membership_end(uuid, date) to authenticated;

-- ── 2. plan_catalogue ────────────────────────────────────────────────────────────────────────────
create table if not exists public.plan_catalogue (
  id                   uuid primary key default gen_random_uuid(),
  code                 text not null unique check (code ~ '^[a-z0-9_]{2,40}$'),
  name                 text not null check (length(btrim(name)) between 1 and 60),
  audience             text not null check (audience in ('individual', 'school', 'any')),
  business_types       text[],                                -- null = any business type
  base_students        int  not null check (base_students >= 0),
  base_price_paise     int  not null check (base_price_paise >= 0),
  currency             text not null default 'INR',
  addon_size           int  check (addon_size is null or addon_size > 0),        -- students per pack; null = no packs
  addon_price_paise    int  check (addon_price_paise is null or addon_price_paise >= 0),
  founder_price_paise  int  check (founder_price_paise is null or founder_price_paise >= 0),
  founder_slots        int  check (founder_slots is null or founder_slots >= 0),
  features             jsonb not null default '{}'::jsonb,   -- {"fees_enabled":true,"grading_enabled":false,…}; missing key = plan leaves it alone
  limits               jsonb not null default '{}'::jsonb,   -- {"partner_limit":2,"branch_limit":null}; null value = no limit
  is_custom            boolean not null default false,       -- the 'legacy' plan
  sort_order           int  not null default 0,
  archived_at          timestamptz,
  created_at           timestamptz not null default now(),
  updated_at           timestamptz not null default now()
);
comment on table public.plan_catalogue is 'CoachBoard plans (13 Dec). Copied onto companies by apply_company_plan; the app never reads it at runtime. Money in paise.';

-- ── 3. company_plans ─────────────────────────────────────────────────────────────────────────────
create table if not exists public.company_plans (
  id                  uuid primary key default gen_random_uuid(),
  company_id          uuid not null references public.companies(id),
  plan_id             uuid not null references public.plan_catalogue(id),
  addon_packs         int  not null default 0 check (addon_packs >= 0),
  bonus_students      int  not null default 0 check (bonus_students >= 0),   -- founding offer extra places
  price_agreed_paise  int  check (price_agreed_paise is null or price_agreed_paise >= 0),  -- monthly; null = plan price
  is_founder          boolean not null default false,
  starts_on           date not null default ((now() at time zone 'Asia/Kolkata')::date),
  ends_on             date,                                   -- null = current
  note                text,
  created_by          uuid references public.profiles(id),
  created_at          timestamptz not null default now()
);
create unique index if not exists company_plans_one_open on public.company_plans(company_id) where ends_on is null;
create index if not exists company_plans_company on public.company_plans(company_id, starts_on desc);
create index if not exists company_plans_plan on public.company_plans(plan_id) where ends_on is null;
comment on table public.company_plans is 'A company''s CoachBoard plan over time. One open row (ends_on null) per company; never deleted.';

-- ── 4. RLS: super admin only (read, add, edit); nobody deletes ───────────────────────────────────
alter table public.plan_catalogue enable row level security;
alter table public.company_plans  enable row level security;

do $$ begin
  create policy "iso plan_catalogue select" on public.plan_catalogue for select to authenticated
    using ((select public.get_my_role()) = 'super_admin');
  create policy "iso plan_catalogue insert" on public.plan_catalogue for insert to authenticated
    with check ((select public.get_my_role()) = 'super_admin');
  create policy "iso plan_catalogue update" on public.plan_catalogue for update to authenticated
    using ((select public.get_my_role()) = 'super_admin') with check ((select public.get_my_role()) = 'super_admin');
  create policy "iso plan_catalogue delete" on public.plan_catalogue for delete to authenticated using (false);
  create policy "iso plan_catalogue active" on public.plan_catalogue as restrictive for all to authenticated
    using ((select public.is_active_login())) with check ((select public.is_active_login()));

  create policy "iso company_plans select" on public.company_plans for select to authenticated
    using ((select public.get_my_role()) = 'super_admin');
  create policy "iso company_plans insert" on public.company_plans for insert to authenticated
    with check ((select public.get_my_role()) = 'super_admin');
  create policy "iso company_plans update" on public.company_plans for update to authenticated
    using ((select public.get_my_role()) = 'super_admin') with check ((select public.get_my_role()) = 'super_admin');
  create policy "iso company_plans delete" on public.company_plans for delete to authenticated using (false);
  create policy "iso company_plans active" on public.company_plans as restrictive for all to authenticated
    using ((select public.is_active_login())) with check ((select public.is_active_login()));
exception when duplicate_object then null; end $$;

revoke all on public.plan_catalogue, public.company_plans from anon, authenticated;
grant select, insert, update on public.plan_catalogue, public.company_plans to authenticated;

-- ── 5. apply_company_plan: one call, all or nothing ──────────────────────────────────────────────
-- p_set = the companies columns to write (worked out by lib/plan-catalogue.ts applyPatch). Only the columns
-- listed below can be written; any other key is ignored. A key that is missing leaves the column alone.
create or replace function public.apply_company_plan(
  p_company uuid, p_plan uuid, p_addon_packs int, p_bonus int, p_price_paise int,
  p_is_founder boolean, p_starts_on date, p_note text, p_set jsonb
) returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_plan  public.plan_catalogue%rowtype;
  v_used  int;
  v_open  public.company_plans%rowtype;
  v_new   uuid;
begin
  if coalesce(public.get_my_role(), '') <> 'super_admin' then
    return jsonb_build_object('ok', false, 'error', 'Only CoachBoard can change a plan.');
  end if;
  select * into v_plan from public.plan_catalogue where id = p_plan;
  if not found then return jsonb_build_object('ok', false, 'error', 'That plan doesn''t exist.'); end if;
  if v_plan.archived_at is not null then return jsonb_build_object('ok', false, 'error', 'That plan is archived.'); end if;
  if coalesce(p_addon_packs, 0) < 0 or coalesce(p_bonus, 0) < 0 or coalesce(p_price_paise, 0) < 0 then
    return jsonb_build_object('ok', false, 'error', 'Packs, bonus and price can''t be below 0.');
  end if;
  if coalesce(p_addon_packs, 0) > 0 and v_plan.addon_size is null then
    return jsonb_build_object('ok', false, 'error', 'This plan has no add-on packs.');
  end if;
  -- Founding: a plan's founding price has a slot count; a founding school on a plan with no founding price
  -- (DSSKA on School S: founding bonus students) uses no slot.
  if p_is_founder and v_plan.founder_slots is not null then
    select count(*) into v_used from public.company_plans
     where plan_id = p_plan and ends_on is null and is_founder and company_id <> p_company;
    if v_plan.founder_slots is not null and v_used >= v_plan.founder_slots then
      return jsonb_build_object('ok', false, 'error', 'No founding spots left on this plan.');
    end if;
  end if;

  select * into v_open from public.company_plans where company_id = p_company and ends_on is null for update;
  if found then
    update public.company_plans set ends_on = greatest(coalesce(p_starts_on, current_date), v_open.starts_on)
     where id = v_open.id;
  end if;

  insert into public.company_plans (company_id, plan_id, addon_packs, bonus_students, price_agreed_paise,
                                    is_founder, starts_on, note, created_by)
  values (p_company, p_plan, coalesce(p_addon_packs, 0), coalesce(p_bonus, 0), p_price_paise,
          coalesce(p_is_founder, false), coalesce(p_starts_on, (now() at time zone 'Asia/Kolkata')::date),
          nullif(btrim(coalesce(p_note, '')), ''), auth.uid())
  returning id into v_new;

  p_set := coalesce(p_set, '{}'::jsonb);
  update public.companies set
    client_limit               = case when p_set ? 'client_limit'  then (p_set->>'client_limit')::int  else client_limit end,
    pt_limit                   = case when p_set ? 'pt_limit'      then (p_set->>'pt_limit')::int      else pt_limit end,
    partner_limit              = case when p_set ? 'partner_limit' then coalesce((p_set->>'partner_limit')::int, 0) else partner_limit end,
    branch_limit               = case when p_set ? 'branch_limit'  then (p_set->>'branch_limit')::int  else branch_limit end,
    fees_enabled               = case when p_set ? 'fees_enabled'               then (p_set->>'fees_enabled')::boolean               else fees_enabled end,
    collections_enabled        = case when p_set ? 'collections_enabled'        then (p_set->>'collections_enabled')::boolean        else collections_enabled end,
    membership_reports_enabled = case when p_set ? 'membership_reports_enabled' then (p_set->>'membership_reports_enabled')::boolean else membership_reports_enabled end,
    grading_enabled            = case when p_set ? 'grading_enabled'            then (p_set->>'grading_enabled')::boolean            else grading_enabled end,
    sensei_logins_enabled      = case when p_set ? 'sensei_logins_enabled'      then (p_set->>'sensei_logins_enabled')::boolean      else sensei_logins_enabled end,
    owner_branches_enabled     = case when p_set ? 'owner_branches_enabled'     then (p_set->>'owner_branches_enabled')::boolean     else owner_branches_enabled end,
    staff_photos_enabled       = case when p_set ? 'staff_photos_enabled'       then (p_set->>'staff_photos_enabled')::boolean       else staff_photos_enabled end,
    client_module_enabled      = case when p_set ? 'client_module_enabled'      then (p_set->>'client_module_enabled')::boolean      else client_module_enabled end,
    ai_plans_enabled           = case when p_set ? 'ai_plans_enabled'           then (p_set->>'ai_plans_enabled')::boolean           else ai_plans_enabled end,
    ai_diet_enabled            = case when p_set ? 'ai_diet_enabled'            then (p_set->>'ai_diet_enabled')::boolean            else ai_diet_enabled end,
    ai_insights_enabled        = case when p_set ? 'ai_insights_enabled'        then (p_set->>'ai_insights_enabled')::boolean        else ai_insights_enabled end,
    feedback_enabled           = case when p_set ? 'feedback_enabled'           then (p_set->>'feedback_enabled')::boolean           else feedback_enabled end,
    session_notes_enabled      = case when p_set ? 'session_notes_enabled'      then (p_set->>'session_notes_enabled')::boolean      else session_notes_enabled end
  where id = p_company;

  return jsonb_build_object('ok', true, 'id', v_new);
end $$;
revoke all on function public.apply_company_plan(uuid, uuid, int, int, int, boolean, date, text, jsonb) from public, anon;
grant execute on function public.apply_company_plan(uuid, uuid, int, int, int, boolean, date, text, jsonb) to authenticated;

-- ── 6. Seed (prices in paise; Anand edits them in Super Admin → Plans) ───────────────────────────
insert into public.plan_catalogue (code, name, audience, business_types, base_students, base_price_paise,
                                   addon_size, addon_price_paise, founder_price_paise, founder_slots,
                                   features, limits, is_custom, sort_order) values
  ('solo_basic', 'Solo Basic', 'individual', null, 50,  49900, 25, 25000, null,  null,
   '{"fees_enabled":false,"collections_enabled":false,"grading_enabled":false,"membership_reports_enabled":false,"sensei_logins_enabled":false,"owner_branches_enabled":true}',
   '{"partner_limit":0,"branch_limit":null}', false, 10),
  ('solo_pro',   'Solo Pro',   'individual', null, 50, 129900, 25, 35000, 89900, 10,
   '{"fees_enabled":true,"collections_enabled":false,"grading_enabled":true,"membership_reports_enabled":true,"sensei_logins_enabled":false,"owner_branches_enabled":true}',
   '{"partner_limit":0,"branch_limit":null}', false, 20),
  ('school_s',   'School S',   'school', array['martial_arts'],  60, 300000, 25, 50000, null, null,
   '{"fees_enabled":true,"collections_enabled":true,"grading_enabled":true,"membership_reports_enabled":true,"owner_branches_enabled":true,"client_module_enabled":true}',
   '{"partner_limit":2,"branch_limit":null}', false, 30),
  ('school_m',   'School M',   'school', array['martial_arts'], 120, 399900, 25, 50000, null, null,
   '{"fees_enabled":true,"collections_enabled":true,"grading_enabled":true,"membership_reports_enabled":true,"owner_branches_enabled":true,"client_module_enabled":true}',
   '{"partner_limit":3,"branch_limit":null}', false, 40),
  ('school_l',   'School L',   'school', array['martial_arts'], 200, 499900, 25, 50000, null, null,
   '{"fees_enabled":true,"collections_enabled":true,"grading_enabled":true,"membership_reports_enabled":true,"owner_branches_enabled":true,"client_module_enabled":true}',
   '{"partner_limit":5,"branch_limit":null}', false, 50),
  ('legacy',     'Legacy / custom', 'any', null, 0, 0, null, null, null, null, '{}', '{}', true, 90)
on conflict (code) do nothing;

-- ── 7. Backfill: every company gets an open Legacy row. No switch or limit is touched. ────────────
insert into public.company_plans (company_id, plan_id, note)
select c.id, (select id from public.plan_catalogue where code = 'legacy'), 'Backfilled 13 Dec'
  from public.companies c
 where not exists (select 1 from public.company_plans cp where cp.company_id = c.id and cp.ends_on is null);

commit;

-- ---------------------------------------------------------------------------------------------
-- Step 2 — checks (read-only)
-- ---------------------------------------------------------------------------------------------
-- select code, name, base_students, base_price_paise, founder_price_paise, founder_slots from public.plan_catalogue order by sort_order;  -- 6 rows
-- select count(*) from public.company_plans where ends_on is null;   -- = companies count from Step 0
-- select count(*) from public.companies where not fees_enabled or collections_enabled;   -- 0
-- Re-run the Step 0 export: identical.
--
-- DSSKA (by hand afterwards, Super Admin → Companies → DSSKA → Plan, not SQL): School S, price ₹2,750, bonus 20,
-- founding ticked, note "Founding dojo: S ₹2,750 / 80, M ₹3,749 / 160, L ₹4,749 / 260". Read the confirm sheet first.
--
-- Run on: Dev (nnxrmaiinbmxfwzefbwx) 13 Dec 2026 — checks passed (6 plans, 8 Legacy rows, switches unchanged). Mumbai (nptxjfvkqjuekgkspemu) 13 Dec 2026 — checks passed (9 Legacy rows, switches unchanged).
