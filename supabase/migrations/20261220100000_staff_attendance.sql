-- 1. Run in: **Dev** — project nnxrmaiinbmxfwzefbwx
--    https://supabase.com/dashboard/project/nnxrmaiinbmxfwzefbwx/sql/new
-- 2. After testing on the dev link, run in: **Mumbai (prod)** — project nptxjfvkqjuekgkspemu
--    https://supabase.com/dashboard/project/nptxjfvkqjuekgkspemu/sql/new
-- Check the project ref in the address bar before running.
--
-- 20 Dec 2026 — Staff attendance: shifts, places (branches + schools) and a location check (ROADMAP #137).
-- DSSKA wants to know whether the sensei actually went to the school; gym owners track coach attendance outside
-- their software. Coaches / senseis / managers check themselves in on their phone; the owner sees who came.
--
-- What it does (additive only: no DROP, no DELETE, no TRUNCATE — CLAUDE.md Rule #1):
--   * work_places: where staff work. kind 'branch' (linked to an existing branches row), 'school' or 'other'.
--     Optional lat / lng + radius (default 150 m) for the location check. Turned off with is_active, never deleted.
--     Every existing branch gets a linked place below (the Places page also adds one for any branch added later).
--   * staff_shifts: regular shifts (weekdays 1 = Mon … 7 = Sun, start / end, default place). A shift is ended by
--     setting valid_to, never deleted, so old months keep their schedule.
--   * staff_attendance: one row per check-in (or per day the owner marked). Absent is never stored: a scheduled
--     shift with no row once it has ended shows as Absent. The original time / status / place are kept the first
--     time the owner corrects a row (original_*), with corrected_by / corrected_at / correction_note.
--   * companies.staff_attendance_enabled (default false) + companies.staff_late_grace_min (default 10): set by
--     super admin at onboarding (Companies → Edit → Staff tools). Owners can't change them: protect_company_columns
--     already refuses any company column but logo / banner for non super admins.
--
-- Who can do what (RLS, same helpers as every other table):
--   * work_places, staff_shifts: read by the gym's staff (owner, partners, coaches / senseis); added and edited by
--     the owner and partners with the "Manage coaches" switch (staff_can('coaches')); super admin all.
--     Clients: nothing.
--   * staff_attendance: read — a staff member their own rows; the owner and partners with the coaches switch the
--     gym's rows; super admin all. Add / edit — super admin only from the browser: every check-in, mark and
--     correction goes through /api/staff-attendance (server key), which works out the location status, the
--     distance and Late on the server, so the chip can't be faked by editing the request.
--   * delete: nobody (Rule #1). Restrictive "active" rule on all three (archived / turned-off logins get nothing).

begin;

-- 1. Places
create table if not exists public.work_places (
  id           uuid primary key default gen_random_uuid(),
  company_id   uuid not null references public.companies(id),
  name         text not null check (length(btrim(name)) between 1 and 80),
  kind         text not null default 'branch' check (kind in ('branch', 'school', 'other')),
  branch_id    uuid references public.branches(id),
  address      text check (address is null or length(address) <= 200),
  lat          double precision check (lat is null or (lat between -90 and 90)),
  lng          double precision check (lng is null or (lng between -180 and 180)),
  radius_m     int not null default 150 check (radius_m between 20 and 5000),
  is_active    boolean not null default true,
  created_by   uuid references public.profiles(id),
  created_at   timestamptz not null default now(),
  check ((lat is null) = (lng is null))
);
create index if not exists work_places_company on public.work_places(company_id);
create unique index if not exists work_places_one_per_branch on public.work_places(branch_id) where branch_id is not null;

-- 2. Regular shifts (a staff member can have 2 a day, e.g. 6–11 and 17–22)
create table if not exists public.staff_shifts (
  id           uuid primary key default gen_random_uuid(),
  company_id   uuid not null references public.companies(id),
  profile_id   uuid not null references public.profiles(id),
  place_id     uuid references public.work_places(id),
  label        text check (label is null or length(label) <= 40),
  weekdays     int[] not null check (cardinality(weekdays) between 1 and 7 and weekdays <@ array[1,2,3,4,5,6,7]),
  start_time   time not null,
  end_time     time not null,
  valid_from   date not null default current_date,
  valid_to     date,
  created_at   timestamptz not null default now(),
  check (end_time > start_time),
  check (valid_to is null or valid_to >= valid_from)
);
create index if not exists staff_shifts_profile on public.staff_shifts(profile_id);
create index if not exists staff_shifts_company on public.staff_shifts(company_id);

-- 3. One row per check-in (or per day marked by the owner)
create table if not exists public.staff_attendance (
  id               uuid primary key default gen_random_uuid(),
  company_id       uuid not null references public.companies(id),
  profile_id       uuid not null references public.profiles(id),
  work_date        date not null,
  shift_id         uuid references public.staff_shifts(id),
  place_id         uuid references public.work_places(id),
  status           text not null default 'present'
                   check (status in ('present', 'late', 'half_day', 'leave_paid', 'leave_unpaid')),
  check_in_at      timestamptz,
  check_out_at     timestamptz,
  in_lat           double precision,
  in_lng           double precision,
  in_accuracy_m    int,
  in_distance_m    int,
  location_status  text check (location_status in ('verified', 'far', 'no_location', 'owner_marked')),
  source           text not null default 'self' check (source in ('self', 'owner')),
  marked_by        uuid references public.profiles(id),
  corrected_by     uuid references public.profiles(id),
  corrected_at     timestamptz,
  correction_note  text check (correction_note is null or length(correction_note) <= 200),
  original_status      text,
  original_check_in_at timestamptz,
  original_place_id    uuid references public.work_places(id),
  created_at       timestamptz not null default now()
);
create unique index if not exists staff_att_one_per_shift
  on public.staff_attendance(profile_id, work_date, shift_id) where shift_id is not null;
-- Without a shift: one row per place per day (a day marked with no place counts as one place)
create unique index if not exists staff_att_one_per_place
  on public.staff_attendance(profile_id, work_date, place_id) nulls not distinct where shift_id is null;
create index if not exists staff_att_company_date on public.staff_attendance(company_id, work_date);
create index if not exists staff_att_profile_date on public.staff_attendance(profile_id, work_date);

-- 4. Company settings (super admin, at onboarding)
alter table public.companies add column if not exists staff_attendance_enabled boolean not null default false;
alter table public.companies add column if not exists staff_late_grace_min int not null default 10;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'companies_staff_late_grace_min_check') then
    alter table public.companies add constraint companies_staff_late_grace_min_check
      check (staff_late_grace_min between 0 and 120);
  end if;
end $$;

-- 5. A place for every existing branch (archived branches get an inactive place)
insert into public.work_places (company_id, name, kind, branch_id, address, is_active)
select b.company_id, left(b.name, 80), 'branch', b.id, b.address, not b.is_archived
from public.branches b
where not exists (select 1 from public.work_places w where w.branch_id = b.id);

-- 6. RLS
alter table public.work_places      enable row level security;
alter table public.staff_shifts     enable row level security;
alter table public.staff_attendance enable row level security;

do $$ begin
  -- work_places
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'work_places' and policyname = 'iso work_places select') then
    create policy "iso work_places select" on public.work_places for select to authenticated
      using ((select public.get_my_role()) = 'super_admin'
        or ((select public.get_my_role()) in ('company_admin', 'partner', 'coach')
            and company_id = (select public.get_my_company_id())));
  end if;
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'work_places' and policyname = 'iso work_places insert') then
    create policy "iso work_places insert" on public.work_places for insert to authenticated
      with check ((select public.get_my_role()) = 'super_admin'
        or ((select public.get_my_role()) in ('company_admin', 'partner')
            and company_id = (select public.get_my_company_id())
            and (select public.staff_can('coaches'))
            and (branch_id is null or exists (select 1 from public.branches b where b.id = work_places.branch_id and b.company_id = work_places.company_id))));
  end if;
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'work_places' and policyname = 'iso work_places update') then
    create policy "iso work_places update" on public.work_places for update to authenticated
      using ((select public.get_my_role()) = 'super_admin'
        or ((select public.get_my_role()) in ('company_admin', 'partner')
            and company_id = (select public.get_my_company_id())
            and (select public.staff_can('coaches'))))
      with check ((select public.get_my_role()) = 'super_admin'
        or ((select public.get_my_role()) in ('company_admin', 'partner')
            and company_id = (select public.get_my_company_id())
            and (select public.staff_can('coaches'))
            and (branch_id is null or exists (select 1 from public.branches b where b.id = work_places.branch_id and b.company_id = work_places.company_id))));
  end if;
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'work_places' and policyname = 'iso work_places delete') then
    create policy "iso work_places delete" on public.work_places for delete to authenticated using (false);
  end if;
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'work_places' and policyname = 'iso work_places active') then
    create policy "iso work_places active" on public.work_places as restrictive for all to authenticated
      using ((select public.is_active_login())) with check ((select public.is_active_login()));
  end if;

  -- staff_shifts (the person must be a coach / partner of the same gym; the place in the same gym)
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'staff_shifts' and policyname = 'iso staff_shifts select') then
    create policy "iso staff_shifts select" on public.staff_shifts for select to authenticated
      using ((select public.get_my_role()) = 'super_admin'
        or ((select public.get_my_role()) in ('company_admin', 'partner', 'coach')
            and company_id = (select public.get_my_company_id())));
  end if;
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'staff_shifts' and policyname = 'iso staff_shifts insert') then
    create policy "iso staff_shifts insert" on public.staff_shifts for insert to authenticated
      with check ((select public.get_my_role()) = 'super_admin'
        or ((select public.get_my_role()) in ('company_admin', 'partner')
            and company_id = (select public.get_my_company_id())
            and (select public.staff_can('coaches'))
            and exists (select 1 from public.profiles p where p.id = staff_shifts.profile_id
                        and p.company_id = staff_shifts.company_id and p.role in ('coach', 'partner'))
            and (place_id is null or exists (select 1 from public.work_places w where w.id = staff_shifts.place_id and w.company_id = staff_shifts.company_id))));
  end if;
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'staff_shifts' and policyname = 'iso staff_shifts update') then
    create policy "iso staff_shifts update" on public.staff_shifts for update to authenticated
      using ((select public.get_my_role()) = 'super_admin'
        or ((select public.get_my_role()) in ('company_admin', 'partner')
            and company_id = (select public.get_my_company_id())
            and (select public.staff_can('coaches'))))
      with check ((select public.get_my_role()) = 'super_admin'
        or ((select public.get_my_role()) in ('company_admin', 'partner')
            and company_id = (select public.get_my_company_id())
            and (select public.staff_can('coaches'))
            and exists (select 1 from public.profiles p where p.id = staff_shifts.profile_id
                        and p.company_id = staff_shifts.company_id and p.role in ('coach', 'partner'))
            and (place_id is null or exists (select 1 from public.work_places w where w.id = staff_shifts.place_id and w.company_id = staff_shifts.company_id))));
  end if;
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'staff_shifts' and policyname = 'iso staff_shifts delete') then
    create policy "iso staff_shifts delete" on public.staff_shifts for delete to authenticated using (false);
  end if;
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'staff_shifts' and policyname = 'iso staff_shifts active') then
    create policy "iso staff_shifts active" on public.staff_shifts as restrictive for all to authenticated
      using ((select public.is_active_login())) with check ((select public.is_active_login()));
  end if;

  -- staff_attendance: reads only from the browser (writes go through /api/staff-attendance)
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'staff_attendance' and policyname = 'iso staff_attendance select') then
    create policy "iso staff_attendance select" on public.staff_attendance for select to authenticated
      using ((select public.get_my_role()) = 'super_admin'
        or (profile_id = (select auth.uid()) and company_id = (select public.get_my_company_id()))
        or ((select public.get_my_role()) in ('company_admin', 'partner')
            and company_id = (select public.get_my_company_id())
            and (select public.staff_can('coaches'))));
  end if;
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'staff_attendance' and policyname = 'iso staff_attendance insert') then
    create policy "iso staff_attendance insert" on public.staff_attendance for insert to authenticated
      with check ((select public.get_my_role()) = 'super_admin');
  end if;
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'staff_attendance' and policyname = 'iso staff_attendance update') then
    create policy "iso staff_attendance update" on public.staff_attendance for update to authenticated
      using ((select public.get_my_role()) = 'super_admin')
      with check ((select public.get_my_role()) = 'super_admin');
  end if;
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'staff_attendance' and policyname = 'iso staff_attendance delete') then
    create policy "iso staff_attendance delete" on public.staff_attendance for delete to authenticated using (false);
  end if;
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'staff_attendance' and policyname = 'iso staff_attendance active') then
    create policy "iso staff_attendance active" on public.staff_attendance as restrictive for all to authenticated
      using ((select public.is_active_login())) with check ((select public.is_active_login()));
  end if;
end $$;

-- Grants: read, add, update. No delete. Logged-out: nothing.
revoke all on public.work_places, public.staff_shifts, public.staff_attendance from anon, authenticated;
grant select, insert, update on public.work_places, public.staff_shifts, public.staff_attendance to authenticated;

commit;

-- ---------------------------------------------------------------------------------------------
-- Checks (read-only)
-- ---------------------------------------------------------------------------------------------
-- Expect 15 rows: select, insert, update, delete, active for each of the three tables
-- select tablename, policyname, permissive, cmd from pg_policies
--   where tablename in ('work_places', 'staff_shifts', 'staff_attendance') order by tablename, policyname;
-- Expect two rows: staff_attendance_enabled boolean false, staff_late_grace_min integer 10
-- select column_name, data_type, column_default from information_schema.columns
--   where table_schema = 'public' and table_name = 'companies' and column_name like 'staff_%';
-- Every branch has a place (expect 0):
-- select count(*) from public.branches b where not exists (select 1 from public.work_places w where w.branch_id = b.id);
--
-- Test on the dev link (QA Dojo, then QA Gym): see the PR's test checklist.
--   0. Super admin → Companies → QA Dojo → Edit → Staff tools: Staff attendance ON, Late after 10 min. Save.
--   1. Owner → ⋯ → Staff attendance → Places: the branches are there; Add school; Set location → Use my location.
--   2. Staff attendance → a sensei → Shifts: Add shift (Tue / Thu, the school).
--   3. Sensei login → I'm here → Check in (allow / deny location). Owner board shows the chip.
--
-- Run in: dev (nnxrmaiinbmxfwzefbwx) 20 Dec 2026. Mumbai (nptxjfvkqjuekgkspemu) 21 Dec 2026.
