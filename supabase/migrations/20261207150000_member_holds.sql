-- 1. Run in: Dev — project nnxrmaiinbmxfwzefbwx
--    SQL Editor: https://supabase.com/dashboard/project/nnxrmaiinbmxfwzefbwx/sql/new
-- 2. After testing on the dev link, run in: Mumbai (prod) — project nptxjfvkqjuekgkspemu
--    SQL Editor: https://supabase.com/dashboard/project/nptxjfvkqjuekgkspemu/sql/new
-- Check the project ref in the address bar before running.
--
-- On hold / back from hold (7 Dec 2026; lib/holds.ts). All company types (gyms call it a freeze; the app says "On hold").
--   One row per hold period. ended_on null = on hold now (at most one open row per member: unique index).
--   On hold counts toward the place limit and billing (the member is NOT archived), but is left out of attendance,
--   reminders, missed counts and exam picking. Belt eligibility adds the hold days (beltEligibleOn); rank_achieved_on
--   is never moved.
--   plan_extended_days: what the owner chose on "Back from hold" (0 = not extended). The membership end date is moved
--   by the app on the latest memberships row (same as Correct current), nothing else about fees.
--
-- Additive only (CLAUDE.md Rule #1): one new table, two indexes, two check constraints, RLS rules. No DROP, DELETE,
-- TRUNCATE; nobody can delete a hold (delete rule = false, no grant).
--
-- RLS (four rules + the restrictive active rule, like every table since 17 Nov):
--   select: owner, partners and coaches (senseis) of the gym; super admin all.
--   insert / update: owner and partners of the gym only (super admin all); the member must be a client of the gym.
--   delete: nobody. Clients: nothing.
--
-- Step 0 (read-only, run first): the table doesn't exist yet. Expect 0 rows.
--
--   select table_name from information_schema.tables where table_schema = 'public' and table_name = 'member_holds';

begin;

create table if not exists public.member_holds (
  id                  uuid primary key default gen_random_uuid(),
  company_id          uuid not null references public.companies(id),
  profile_id          uuid not null references public.profiles(id),
  started_on          date not null,
  expected_return_on  date,
  ended_on            date,            -- null = currently on hold
  reason              text,
  note                text,
  plan_extended_days  int,             -- what the dojo chose on restore (0 = not extended)
  created_by          uuid references public.profiles(id),
  ended_by            uuid references public.profiles(id),
  created_at          timestamptz not null default now(),
  constraint member_holds_end_after_start check (ended_on is null or ended_on >= started_on),
  constraint member_holds_back_after_start check (expected_return_on is null or expected_return_on > started_on)
);

create unique index if not exists member_holds_one_open
  on public.member_holds(profile_id) where ended_on is null;
create index if not exists member_holds_company on public.member_holds(company_id);
create index if not exists member_holds_profile on public.member_holds(profile_id);

comment on table public.member_holds is
  'On hold periods (lib/holds.ts). ended_on null = on hold now. Counts toward limits / billing; never deleted.';

alter table public.member_holds enable row level security;

create policy "iso member_holds select" on public.member_holds for select to authenticated
  using ((select public.get_my_role()) = 'super_admin'
    or ((select public.get_my_role()) in ('company_admin', 'partner', 'coach') and company_id = (select public.get_my_company_id())));

create policy "iso member_holds insert" on public.member_holds for insert to authenticated
  with check ((select public.get_my_role()) = 'super_admin'
    or ((select public.get_my_role()) in ('company_admin', 'partner')
        and company_id = (select public.get_my_company_id())
        and exists (select 1 from public.profiles p where p.id = member_holds.profile_id
                    and p.company_id = member_holds.company_id and p.role = 'client')));

create policy "iso member_holds update" on public.member_holds for update to authenticated
  using ((select public.get_my_role()) = 'super_admin'
    or ((select public.get_my_role()) in ('company_admin', 'partner') and company_id = (select public.get_my_company_id())))
  with check ((select public.get_my_role()) = 'super_admin'
    or ((select public.get_my_role()) in ('company_admin', 'partner')
        and company_id = (select public.get_my_company_id())
        and exists (select 1 from public.profiles p where p.id = member_holds.profile_id
                    and p.company_id = member_holds.company_id and p.role = 'client')));

create policy "iso member_holds delete" on public.member_holds for delete to authenticated using (false);

-- Restrictive active rule (archived logins get nothing), same as every other table
create policy "iso member_holds active" on public.member_holds as restrictive for all to authenticated
  using ((select public.is_active_login())) with check ((select public.is_active_login()));

-- Grants: read, add, update. No delete. Logged-out: nothing.
revoke all on public.member_holds from anon, authenticated;
grant select, insert, update on public.member_holds to authenticated;

commit;

-- ---------------------------------------------------------------------------------------------
-- Step 2 — checks (read-only)
-- ---------------------------------------------------------------------------------------------
-- select policyname, cmd, permissive from pg_policies where tablename = 'member_holds' order by policyname;
--   -- 5 rows: active (RESTRICTIVE, ALL), delete, insert, select, update
-- select indexname from pg_indexes where tablename = 'member_holds' order by indexname;
--   -- member_holds_company, member_holds_one_open, member_holds_pkey, member_holds_profile
--
-- Step 3 — test on dev (QA Dojo, an E2E student; rolls back). Fill in the ids.
-- begin;
-- set local role authenticated;
-- select set_config('request.jwt.claims', json_build_object('sub', '<SENSEI>', 'role', 'authenticated')::text, true);
-- insert into public.member_holds (company_id, profile_id, started_on) values ('<QA DOJO>', '<STUDENT>', current_date);
--   -- expect: new row violates row-level security policy (coaches read only)
-- rollback;
--
-- Undo (only with Anand's approval): nothing to undo in place; the app probes the table and hides On hold when it's
-- missing. The table stays (Rule #1).
--
-- Run log:
-- - Dev (nnxrmaiinbmxfwzefbwx): Step 1 run by Anand on 7 Dec 2026. Step 3: sensei insert refused by RLS (as expected); member_holds empty after.
-- - Mumbai (nptxjfvkqjuekgkspemu): Step 1 run by Anand on 7 Dec 2026 (before 20261207180000_billable_counts.sql).
