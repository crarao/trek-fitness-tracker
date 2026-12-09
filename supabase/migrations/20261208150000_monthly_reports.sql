-- 1. Run in: Dev — project nnxrmaiinbmxfwzefbwx
--    SQL Editor: https://supabase.com/dashboard/project/nnxrmaiinbmxfwzefbwx/sql/new
-- 2. After testing on the dev link, run in: Mumbai (prod) — project nptxjfvkqjuekgkspemu
--    SQL Editor: https://supabase.com/dashboard/project/nptxjfvkqjuekgkspemu/sql/new
-- Check the project ref in the address bar before running.
--
-- Monthly report for gyms (8 Dec 2026, ROADMAP #126; lib/gym-report.ts, app/company/reports/gym-report.tsx).
--   monthly_reports: one saved report per gym per calendar month (month = its first day). `data` holds the PT
--   section's numbers and lists as JSON (GymReportData). Only PAST months are saved (the current month is live and
--   never saved; the database refuses it too). Saved the first time a past month is opened; Recalculate updates it.
--   The membership section (fee amounts) is never saved here: it is worked out live, only for people with the money
--   switch, so a manager without money can't read amounts from a saved report (Anand, 8 Dec).
--   companies.membership_reports_enabled: super admin switch (Companies → Edit → Staff tools → Membership in monthly
--   report). Off by default (Giga Gym: off). protect_company_columns already stops owners changing it.
--
-- Additive only (CLAUDE.md Rule #1): one new column, one new table, RLS rules. No DROP, DELETE, TRUNCATE;
-- nobody can delete a report (delete rule = false, no grant).
--
-- RLS (four rules + the restrictive active rule):
--   select: owner and partners (managers) of the gym; super admin all. Coaches and clients: nothing.
--   insert / update: the same people, only for a past month (before this month in India time), month = a 1st,
--   generated_by = the person saving.
--   delete: nobody.
--
-- Step 0 (read-only, run first): expect 0 rows each.
--   select table_name from information_schema.tables where table_schema = 'public' and table_name = 'monthly_reports';
--   select column_name from information_schema.columns where table_name = 'companies' and column_name = 'membership_reports_enabled';

begin;

alter table public.companies add column if not exists membership_reports_enabled boolean not null default false;
comment on column public.companies.membership_reports_enabled is
  'Super admin switch: the gym monthly report shows the membership section (fees, overdue, renewals). Default off.';

create table if not exists public.monthly_reports (
  id              uuid primary key default gen_random_uuid(),
  company_id      uuid not null references public.companies(id),
  month           date not null,
  data            jsonb not null,
  generated_at    timestamptz not null default now(),
  generated_by    uuid references public.profiles(id),
  report_version  int not null default 1,
  constraint monthly_reports_first_day check (extract(day from month) = 1),
  constraint monthly_reports_one_per_month unique (company_id, month)
);
comment on table public.monthly_reports is
  'Saved gym monthly reports (lib/gym-report.ts): past months only, PT numbers as JSON, never deleted.';

alter table public.monthly_reports enable row level security;

create policy "iso monthly_reports select" on public.monthly_reports for select to authenticated
  using ((select public.get_my_role()) = 'super_admin'
    or ((select public.get_my_role()) in ('company_admin', 'partner') and company_id = (select public.get_my_company_id())));

create policy "iso monthly_reports insert" on public.monthly_reports for insert to authenticated
  with check (
    ((select public.get_my_role()) = 'super_admin'
      or ((select public.get_my_role()) in ('company_admin', 'partner') and company_id = (select public.get_my_company_id())))
    and month < date_trunc('month', (now() at time zone 'Asia/Kolkata'))::date
    and generated_by = (select auth.uid()));

create policy "iso monthly_reports update" on public.monthly_reports for update to authenticated
  using ((select public.get_my_role()) = 'super_admin'
    or ((select public.get_my_role()) in ('company_admin', 'partner') and company_id = (select public.get_my_company_id())))
  with check (
    ((select public.get_my_role()) = 'super_admin'
      or ((select public.get_my_role()) in ('company_admin', 'partner') and company_id = (select public.get_my_company_id())))
    and month < date_trunc('month', (now() at time zone 'Asia/Kolkata'))::date
    and generated_by = (select auth.uid()));

create policy "iso monthly_reports delete" on public.monthly_reports for delete to authenticated using (false);

-- Restrictive active rule (archived / turned-off logins get nothing), same as every other table
create policy "iso monthly_reports active" on public.monthly_reports as restrictive for all to authenticated
  using ((select public.is_active_login())) with check ((select public.is_active_login()));

-- Grants: read, add, update. No delete. Logged-out: nothing.
revoke all on public.monthly_reports from anon, authenticated;
grant select, insert, update on public.monthly_reports to authenticated;

commit;

-- ---------------------------------------------------------------------------------------------
-- Step 2 — checks (read-only)
-- ---------------------------------------------------------------------------------------------
-- select policyname, cmd, permissive from pg_policies where tablename = 'monthly_reports' order by policyname;
--   -- 5 rows: active (RESTRICTIVE, ALL), delete, insert, select, update
-- select membership_reports_enabled, count(*) from public.companies group by 1;   -- every gym: false
--
-- Step 3 — test on dev (rolls back). Fill in the ids.
-- begin;
-- set local role authenticated;
-- select set_config('request.jwt.claims', json_build_object('sub', '<QA GYM COACH>', 'role', 'authenticated')::text, true);
-- select count(*) from public.monthly_reports;   -- expect 0 (coaches see nothing)
-- select set_config('request.jwt.claims', json_build_object('sub', '<QA GYM OWNER>', 'role', 'authenticated')::text, true);
-- insert into public.monthly_reports (company_id, month, data, generated_by)
--   values ('<QA GYM>', date_trunc('month', now() at time zone 'Asia/Kolkata')::date, '{}', '<QA GYM OWNER>');
--   -- expect: new row violates row-level security policy (current month is never saved)
-- rollback;
--
-- Undo (only with Anand's approval): nothing to undo in place; the app probes the table and shows the live report
-- without saving when it's missing. The table and column stay (Rule #1).
--
-- Run log:
-- - Dev (nnxrmaiinbmxfwzefbwx): Step 1 run by Anand on 8 Dec 2026. Step 2: 5 rules (active RESTRICTIVE ALL, delete, insert, select, update) as expected.
-- - Mumbai (nptxjfvkqjuekgkspemu): Step 1 run by Anand on 8 Dec 2026 (after 20261208120000_manager_permissions.sql). Step 2: 5 rules.
