-- 1. Run in: Dev — project nnxrmaiinbmxfwzefbwx
--    SQL Editor: https://supabase.com/dashboard/project/nnxrmaiinbmxfwzefbwx/sql/new
-- 2. After testing on the dev link, run in: Mumbai (prod) — project nptxjfvkqjuekgkspemu
--    SQL Editor: https://supabase.com/dashboard/project/nptxjfvkqjuekgkspemu/sql/new
-- Check the project ref in the address bar before running.
--
-- Billable student counts, plans, dojo subscriptions, daily snapshots (7 Dec 2026, ROADMAP #122, phase 1:
-- count, snapshot, display. No invoices, payments or plan switching). Rules in lib/billing-plans.ts.
--
--   Billable = active + on hold = every non-archived client (role 'client'):
--     archived = profiles.archived_at is not null
--     on hold  = not archived and an open member_holds row (ended_on null)   ← needs #121 (member_holds) first
--     active   = not archived and no open hold
--   Money in paise (integers). Plans: Small 60 / ₹3,000, Medium 120 / ₹3,999, Large 200 / ₹4,999.
--   companies.client_limit (the hard cap on adding students) is NOT changed: separate from the plan limit.
--
-- Additive only (CLAUDE.md Rule #1): three new tables, one view, two functions (+ one trigger function), RLS
-- rules, seed rows with on conflict do nothing. No DROP, DELETE or TRUNCATE. Nobody can delete a row (delete
-- rules = false, no delete grant).
--
-- RLS (four rules + the restrictive active rule per table, like every table since 17 Nov):
--   plans                    read: everyone signed in. Writes: service role only (no write rules).
--   dojo_subscriptions       read: super admin all; owner + partners their own company. Add / edit: super admin.
--   student_count_snapshots  read: same as dojo_subscriptions. Writes: only take_student_count_snapshots()
--                            (security definer, callable by the service role only).
--   dojo_billable_counts     view with security_invoker: the reader's own rules apply, and it only lists
--                            companies whose dojo_subscriptions row they can read (owner / partner / super admin).
--
-- Step 0 (read-only, run first). Expect:
--   a) 0 rows (none of the new objects exist yet)
--      select table_name from information_schema.tables where table_schema = 'public'
--        and table_name in ('plans', 'dojo_subscriptions', 'student_count_snapshots', 'dojo_billable_counts');
--   b) 1 row: member_holds exists (#121 SQL). If 0 rows, run 20261207150000_member_holds.sql first.
--      select table_name from information_schema.tables where table_schema = 'public' and table_name = 'member_holds';
--   c) the dojos that will be seeded (Mumbai 7 Dec: Grand Master / dsska, QA Dojo / qadojo; dev: QA Dojo)
--      select name, slug, is_test from public.companies where business_type = 'martial_arts' order by name;

begin;

-- ── 1. plans ─────────────────────────────────────────────────────────────────────────────────────
create table if not exists public.plans (
  id            uuid primary key default gen_random_uuid(),
  code          text not null unique check (code in ('small', 'medium', 'large')),
  name          text not null,
  max_students  int  not null check (max_students > 0),
  price_paise   int  not null check (price_paise >= 0),
  sort_order    int  not null,
  is_active     boolean not null default true,
  created_at    timestamptz not null default now()
);
comment on table public.plans is 'CoachBoard plan tiers for dojos (lib/billing-plans.ts). Money in paise.';

insert into public.plans (code, name, max_students, price_paise, sort_order) values
  ('small',  'Small',   60, 300000, 1),
  ('medium', 'Medium', 120, 399900, 2),
  ('large',  'Large',  200, 499900, 3)
on conflict (code) do nothing;

-- ── 2. dojo_subscriptions ────────────────────────────────────────────────────────────────────────
create table if not exists public.dojo_subscriptions (
  id              uuid primary key default gen_random_uuid(),
  company_id      uuid not null unique references public.companies(id),
  plan_id         uuid not null references public.plans(id),
  discount_paise  int  not null default 0 check (discount_paise >= 0),
  grace_students  int  not null default 5 check (grace_students >= 0),
  due_day         int  not null default 10 check (due_day between 1 and 28),
  started_on      date not null default ((now() at time zone 'Asia/Kolkata')::date),
  notes           text,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);
comment on table public.dojo_subscriptions is 'A dojo''s current plan, discount and grace (one row per company). Money in paise.';

create or replace function public.dojo_subscriptions_set_updated_at()
returns trigger language plpgsql set search_path = public as $$
begin
  new.updated_at := now();
  return new;
end $$;
revoke execute on function public.dojo_subscriptions_set_updated_at() from public, anon, authenticated;

create or replace trigger dojo_subscriptions_set_updated_at
  before update on public.dojo_subscriptions
  for each row execute function public.dojo_subscriptions_set_updated_at();

-- Seed: DSSKA on Small with ₹250 off; every other dojo (business_type martial_arts, test accounts too) on Small
insert into public.dojo_subscriptions (company_id, plan_id, discount_paise)
select c.id, (select id from public.plans where code = 'small'), case when c.slug = 'dsska' then 25000 else 0 end
  from public.companies c
 where c.business_type = 'martial_arts'
on conflict (company_id) do nothing;

-- ── 3. student_count_snapshots ───────────────────────────────────────────────────────────────────
create table if not exists public.student_count_snapshots (
  id              uuid primary key default gen_random_uuid(),
  company_id      uuid not null references public.companies(id),
  snapshot_date   date not null,
  active_count    int  not null,
  on_hold_count   int  not null,
  archived_count  int  not null,
  billable_count  int  not null,
  plan_id         uuid references public.plans(id),
  created_at      timestamptz not null default now(),
  unique (company_id, snapshot_date)
);
comment on table public.student_count_snapshots is 'One row per dojo per day (IST). Written only by take_student_count_snapshots().';

-- ── 4. View: counts per subscribed dojo ──────────────────────────────────────────────────────────
create or replace view public.dojo_billable_counts with (security_invoker = true) as
select s.company_id,
       count(p.id) filter (where p.archived_at is null and h.profile_id is null)::int     as active_count,
       count(p.id) filter (where p.archived_at is null and h.profile_id is not null)::int as on_hold_count,
       count(p.id) filter (where p.archived_at is not null)::int                          as archived_count,
       count(p.id) filter (where p.archived_at is null)::int                              as billable_count
  from public.dojo_subscriptions s
  left join public.profiles p on p.company_id = s.company_id and p.role = 'client'
  left join public.member_holds h on h.profile_id = p.id and h.ended_on is null
 group by s.company_id;
comment on view public.dojo_billable_counts is 'Billable = active + on hold (not archived). security_invoker: the reader''s rules apply.';

-- ── 5. Snapshot function (service role only) ─────────────────────────────────────────────────────
create or replace function public.take_student_count_snapshots(
  p_date date default ((now() at time zone 'Asia/Kolkata')::date)
) returns int
language plpgsql security definer set search_path = public as $$
declare
  n int;
begin
  insert into public.student_count_snapshots
    (company_id, snapshot_date, active_count, on_hold_count, archived_count, billable_count, plan_id)
  select v.company_id, p_date, v.active_count, v.on_hold_count, v.archived_count, v.billable_count, s.plan_id
    from public.dojo_billable_counts v
    join public.dojo_subscriptions s on s.company_id = v.company_id
  on conflict (company_id, snapshot_date) do update
    set active_count = excluded.active_count, on_hold_count = excluded.on_hold_count,
        archived_count = excluded.archived_count, billable_count = excluded.billable_count,
        plan_id = excluded.plan_id;
  get diagnostics n = row_count;
  return n;
end $$;
revoke execute on function public.take_student_count_snapshots(date) from public, anon, authenticated;
grant execute on function public.take_student_count_snapshots(date) to service_role;

-- ── 6. RLS ───────────────────────────────────────────────────────────────────────────────────────
alter table public.plans                   enable row level security;
alter table public.dojo_subscriptions      enable row level security;
alter table public.student_count_snapshots enable row level security;

-- plans: everyone signed in reads; nobody writes from the browser (service role bypasses RLS)
create policy "iso plans select" on public.plans for select to authenticated using (true);
create policy "iso plans insert" on public.plans for insert to authenticated with check (false);
create policy "iso plans update" on public.plans for update to authenticated using (false) with check (false);
create policy "iso plans delete" on public.plans for delete to authenticated using (false);

-- dojo_subscriptions: super admin all; owner + partners read their own; super admin adds / edits
create policy "iso dojo_subscriptions select" on public.dojo_subscriptions for select to authenticated
  using ((select public.get_my_role()) = 'super_admin'
    or ((select public.get_my_role()) in ('company_admin', 'partner') and company_id = (select public.get_my_company_id())));
create policy "iso dojo_subscriptions insert" on public.dojo_subscriptions for insert to authenticated
  with check ((select public.get_my_role()) = 'super_admin');
create policy "iso dojo_subscriptions update" on public.dojo_subscriptions for update to authenticated
  using ((select public.get_my_role()) = 'super_admin') with check ((select public.get_my_role()) = 'super_admin');
create policy "iso dojo_subscriptions delete" on public.dojo_subscriptions for delete to authenticated using (false);

-- student_count_snapshots: read like dojo_subscriptions; written only by the function
create policy "iso student_count_snapshots select" on public.student_count_snapshots for select to authenticated
  using ((select public.get_my_role()) = 'super_admin'
    or ((select public.get_my_role()) in ('company_admin', 'partner') and company_id = (select public.get_my_company_id())));
create policy "iso student_count_snapshots insert" on public.student_count_snapshots for insert to authenticated with check (false);
create policy "iso student_count_snapshots update" on public.student_count_snapshots for update to authenticated using (false) with check (false);
create policy "iso student_count_snapshots delete" on public.student_count_snapshots for delete to authenticated using (false);

-- Restrictive active rule (archived logins get nothing), same as every other table
create policy "iso plans active" on public.plans as restrictive for all to authenticated
  using ((select public.is_active_login())) with check ((select public.is_active_login()));
create policy "iso dojo_subscriptions active" on public.dojo_subscriptions as restrictive for all to authenticated
  using ((select public.is_active_login())) with check ((select public.is_active_login()));
create policy "iso student_count_snapshots active" on public.student_count_snapshots as restrictive for all to authenticated
  using ((select public.is_active_login())) with check ((select public.is_active_login()));

-- Grants. Logged-out: nothing. No delete for anyone signed in.
revoke all on public.plans, public.dojo_subscriptions, public.student_count_snapshots, public.dojo_billable_counts
  from anon, authenticated;
grant select on public.plans, public.student_count_snapshots, public.dojo_billable_counts to authenticated;
grant select, insert, update on public.dojo_subscriptions to authenticated;

-- First snapshot (today, IST), so the cards have a starting point
select public.take_student_count_snapshots();

commit;

-- ---------------------------------------------------------------------------------------------
-- Step 2 — checks (read-only)
-- ---------------------------------------------------------------------------------------------
-- select code, name, max_students, price_paise from public.plans order by sort_order;         -- 3 rows
-- select c.name, p.code, s.discount_paise, s.grace_students from public.dojo_subscriptions s
--   join public.companies c on c.id = s.company_id join public.plans p on p.id = s.plan_id;   -- one per dojo
-- select * from public.dojo_billable_counts;
-- select tablename, policyname, cmd, permissive from pg_policies
--  where tablename in ('plans', 'dojo_subscriptions', 'student_count_snapshots') order by 1, 2;  -- 15 rows
--
-- Step 3 — run the snapshot twice for the same day: still one row per dojo (rolls back)
-- begin;
-- select public.take_student_count_snapshots('2026-12-01');
-- select public.take_student_count_snapshots('2026-12-01');
-- select company_id, count(*) from public.student_count_snapshots where snapshot_date = '2026-12-01' group by 1;
--   -- every count = 1
-- rollback;
--
-- Step 4 — RLS: the owner of dojo A can't read dojo B (rolls back on purpose; the message is the result).
--   Dojo A = QA Dojo. Dojo B = QA Gym, given a subscription row inside the block only (no new company needed).
--   The block always ends in an error, so nothing is saved.
-- do $$
-- declare a uuid; owner_a uuid; b uuid; subs int; snaps int; view_b int; own int; fn_ok boolean := false;
-- begin
--   select id into a from public.companies where slug = 'qadojo';
--   select id into b from public.companies where slug = 'qagym';
--   if a is null or b is null then raise exception 'qadojo or qagym not found in this project'; end if;
--   select id into owner_a from public.profiles where company_id = a and role = 'company_admin' and archived_at is null limit 1;
--   if owner_a is null then raise exception 'QA Dojo has no active owner login'; end if;
--   insert into public.dojo_subscriptions (company_id, plan_id)
--     values (b, (select id from public.plans where code = 'small')) on conflict (company_id) do nothing;
--   perform public.take_student_count_snapshots();
--   perform set_config('request.jwt.claims', json_build_object('sub', owner_a, 'role', 'authenticated')::text, true);
--   perform set_config('role', 'authenticated', true);
--   select count(*) into subs   from public.dojo_subscriptions      where company_id = b;
--   select count(*) into snaps  from public.student_count_snapshots where company_id = b;
--   select count(*) into view_b from public.dojo_billable_counts    where company_id = b;
--   select count(*) into own    from public.dojo_subscriptions      where company_id = a;
--   begin perform public.take_student_count_snapshots(); fn_ok := true; exception when insufficient_privilege then null; end;
--   raise exception 'RESULT (rolled back): dojo B subscriptions % (want 0), dojo B snapshots % (want 0), dojo B counts % (want 0), own subscription % (want 1), owner can run snapshot fn: % (want false)',
--     subs, snaps, view_b, own, fn_ok;
-- end $$;
--
-- Optional — pg_cron instead of the Vercel Cron (only if `select extname from pg_extension where extname = 'pg_cron'`
-- returns a row; then remove nothing, just leave CRON_SECRET unset so the Vercel route refuses every call):
-- select cron.schedule('student-count-snapshots', '35 18 * * *', $$select public.take_student_count_snapshots()$$);
--
-- Undo (only with Anand's approval): nothing is undone in place; the app probes the tables and hides the
-- card / page when they're missing. The tables stay (Rule #1).
--
-- Run log:
-- - Dev (nnxrmaiinbmxfwzefbwx): not run yet.
-- - Mumbai (nptxjfvkqjuekgkspemu): not run yet (needs member_holds first).
