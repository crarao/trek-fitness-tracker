-- 1. Run in: Dev — project nnxrmaiinbmxfwzefbwx
--    SQL Editor: https://supabase.com/dashboard/project/nnxrmaiinbmxfwzefbwx/sql/new
-- 2. After testing on the dev link, run in: Mumbai (prod) — project nptxjfvkqjuekgkspemu
--    SQL Editor: https://supabase.com/dashboard/project/nptxjfvkqjuekgkspemu/sql/new
-- Check the project ref in the address bar before running.
--
-- Manager logins with permissions (8 Dec 2026, Gigagym; ROADMAP #125; lib/staff-permissions.ts).
--   Super admin adds the owner. The owner adds managers (role 'partner', up to companies.partner_limit, which stays
--   super admin only) and picks per manager what they may see and do. Managers are turned off, never deleted.
--
--   profiles.staff_permissions (jsonb, null = everything allowed, so existing partners keep full access):
--     {"money": false, "members": true, "leads": false, "coaches": true, "training": true}; a key set to false = refused.
--       money    : read memberships (amounts, revenue) and subscription_payments (what the gym pays CoachBoard)
--       members  : edit / archive clients, add memberships (record a fee), holds
--       leads    : the leads table
--       coaches  : coach logins (server routes only; nothing in the database to change)
--       training : write plans, sessions, feedback, exercise logs, attendance, class logs, leave
--     Only the server (owner via /api/managers, super admin) changes it: trigger protect_staff_access.
--   companies.partner_word (text, null = "Partner"): the gym's word for the role, e.g. "Manager". Super admin only
--     (protect_company_columns already refuses every column but the logo / banner for owners).
--
--   Database rules: public.staff_can(key) is true for every caller except a partner whose switch is off. Each switch
--   is a RESTRICTIVE rule (ANDed with the existing iso rules, which are not changed):
--     memberships        select / update / delete need money; insert needs members (a manager without money can
--                        still record a fee they collected, without reading any amount back)
--     subscription_payments  select needs money
--     leads              everything needs leads
--     member_holds       insert / update need members
--     weekly_plans, logged_sessions, session_feedback, exercise_logs, attendance, batch_classes,
--     batch_class_activities, student_leaves   insert / update / delete need training (reading stays)
--     profiles           trigger: a partner editing a client needs members (diet plan alone: training)
--   A manager without money sees membership plan + dates through rpc('gym_membership_status') (no amounts) and moves
--   an end date after a hold with rpc('extend_membership_end').
--
--   Turned-off managers: profiles.archived_at set by the server + an Auth ban (like coaches). get_my_role(),
--   get_my_company_id() and is_active_login() now also treat an archived partner as no login (17 Nov file, same
--   functions, 'partner' added to the list). The owner (company_admin) and super admin are never affected.
--
-- Additive only (CLAUDE.md Rule #1): new columns, functions, trigger and restrictive rules. No DROP, DELETE, TRUNCATE.
-- Safe to run twice.
--
-- Step 0 (read-only, run first): the 17 Nov helpers are still the live ones (each should show
-- "role in ('client', 'coach')"). If they look different, stop and send them to Claude.
--
--   select pg_get_functiondef('public.get_my_role()'::regprocedure);
--   select pg_get_functiondef('public.is_active_login()'::regprocedure);

begin;

-- 1. Columns
alter table public.profiles add column if not exists staff_permissions jsonb;
alter table public.companies add column if not exists partner_word text;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'companies_partner_word_check') then
    alter table public.companies add constraint companies_partner_word_check
      check (partner_word is null or char_length(partner_word) between 2 and 20);
  end if;
  if not exists (select 1 from pg_constraint where conname = 'profiles_staff_permissions_check') then
    alter table public.profiles add constraint profiles_staff_permissions_check
      check (staff_permissions is null or jsonb_typeof(staff_permissions) = 'object');
  end if;
end $$;

-- 2. A turned-off manager is no login (17 Nov helpers, 'partner' added)
create or replace function public.is_active_login()
returns boolean language sql stable security definer set search_path = public as $$
  select not exists (
    select 1 from profiles
    where id = auth.uid() and role in ('client', 'coach', 'partner') and archived_at is not null
  );
$$;
create or replace function public.get_my_role()
returns text language sql stable security definer set search_path = public as $$
  select role from profiles
  where id = auth.uid() and not (role in ('client', 'coach', 'partner') and archived_at is not null)
  limit 1;
$$;
create or replace function public.get_my_company_id()
returns uuid language sql stable security definer set search_path = public as $$
  select company_id from profiles
  where id = auth.uid() and not (role in ('client', 'coach', 'partner') and archived_at is not null)
  limit 1;
$$;

-- 3. staff_can(key): false only for a partner whose switch is set to false
create or replace function public.staff_can(p_key text)
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((
    select case when p.role = 'partner'
                then not coalesce((p.staff_permissions -> p_key) = 'false'::jsonb, false)
                else true end
    from profiles p where p.id = auth.uid()
  ), true);
$$;
revoke all on function public.staff_can(text) from public, anon;
grant execute on function public.staff_can(text) to authenticated;

-- 4. Restrictive rules (each created only if missing)
do $$
declare
  r record;
  t text;
  act text;
begin
  for r in select * from (values
      ('memberships', 'select', 'money'),
      ('memberships', 'update', 'money'),
      ('memberships', 'delete', 'money'),
      ('memberships', 'insert', 'members'),
      ('subscription_payments', 'select', 'money'),
      ('leads', 'select', 'leads'),
      ('leads', 'insert', 'leads'),
      ('leads', 'update', 'leads'),
      ('leads', 'delete', 'leads'),
      ('member_holds', 'insert', 'members'),
      ('member_holds', 'update', 'members')
    ) as v(tbl, cmd, perm)
  loop
    if to_regclass('public.' || r.tbl) is null then raise notice 'skipped % (no table)', r.tbl; continue; end if;
    if exists (select 1 from pg_policies where schemaname = 'public' and tablename = r.tbl
               and policyname = 'iso ' || r.tbl || ' manager ' || r.cmd) then continue; end if;
    if r.cmd = 'insert' then
      execute format('create policy %I on public.%I as restrictive for insert to authenticated with check ((select public.staff_can(%L)))',
        'iso ' || r.tbl || ' manager ' || r.cmd, r.tbl, r.perm);
    elsif r.cmd = 'update' then
      execute format('create policy %I on public.%I as restrictive for update to authenticated using ((select public.staff_can(%L))) with check ((select public.staff_can(%L)))',
        'iso ' || r.tbl || ' manager ' || r.cmd, r.tbl, r.perm, r.perm);
    else
      execute format('create policy %I on public.%I as restrictive for %s to authenticated using ((select public.staff_can(%L)))',
        'iso ' || r.tbl || ' manager ' || r.cmd, r.tbl, r.cmd, r.perm);
    end if;
  end loop;

  -- Training writes (reading stays for everyone who could read before)
  foreach t in array array['weekly_plans', 'logged_sessions', 'session_feedback', 'exercise_logs', 'attendance',
                           'batch_classes', 'batch_class_activities', 'student_leaves'] loop
    if to_regclass('public.' || t) is null then raise notice 'skipped % (no table)', t; continue; end if;
    foreach act in array array['insert', 'update', 'delete'] loop
      if exists (select 1 from pg_policies where schemaname = 'public' and tablename = t
                 and policyname = 'iso ' || t || ' manager ' || act) then continue; end if;
      if act = 'insert' then
        execute format('create policy %I on public.%I as restrictive for insert to authenticated with check ((select public.staff_can(''training'')))',
          'iso ' || t || ' manager ' || act, t);
      elsif act = 'update' then
        execute format('create policy %I on public.%I as restrictive for update to authenticated using ((select public.staff_can(''training''))) with check ((select public.staff_can(''training'')))',
          'iso ' || t || ' manager ' || act, t);
      else
        execute format('create policy %I on public.%I as restrictive for delete to authenticated using ((select public.staff_can(''training'')))',
          'iso ' || t || ' manager ' || act, t);
      end if;
    end loop;
  end loop;
end $$;

-- 5. profiles: permissions and a manager's on / off only from the server; a manager's client edits follow the switches
create or replace function public.protect_staff_access()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_role text;
begin
  if auth.uid() is null then return new; end if;                 -- server-side API routes
  v_role := public.get_my_role();
  if v_role = 'super_admin' then return new; end if;
  if new.staff_permissions is distinct from old.staff_permissions then
    raise exception 'Only the owner can change what a login may do';
  end if;
  if old.role = 'partner' and new.archived_at is distinct from old.archived_at then
    raise exception 'Only the owner can turn this login on or off';
  end if;
  if v_role = 'partner' and old.role = 'client' then
    if (to_jsonb(new) - 'diet_plan' - 'updated_at') is distinct from (to_jsonb(old) - 'diet_plan' - 'updated_at')
       and not public.staff_can('members') then
      raise exception 'Editing members is turned off for your login. Ask the owner.';
    end if;
    if new.diet_plan is distinct from old.diet_plan and not public.staff_can('training') then
      raise exception 'Plans and training are turned off for your login. Ask the owner.';
    end if;
  end if;
  return new;
end $$;
revoke all on function public.protect_staff_access() from public, anon, authenticated;
do $$ begin
  if not exists (select 1 from pg_trigger where tgname = 'protect_staff_access' and tgrelid = 'public.profiles'::regclass) then
    create trigger protect_staff_access before update on public.profiles
      for each row execute function public.protect_staff_access();
  end if;
end $$;

-- 6. Membership plan + dates without amounts, for the owner and managers of the gym (every row, newest first)
create or replace function public.gym_membership_status()
returns table (id uuid, profile_id uuid, plan_type text, start_date date, end_date date, currency text, created_at timestamptz)
language sql stable security definer set search_path = public as $$
  select m.id, m.profile_id, m.plan_type, m.start_date, m.end_date, m.currency, m.created_at
  from public.memberships m
  where public.get_my_role() in ('company_admin', 'partner')
    and m.company_id = public.get_my_company_id()
  order by m.start_date desc, m.created_at desc
$$;
revoke all on function public.gym_membership_status() from public, anon;
grant execute on function public.gym_membership_status() to authenticated;

-- 7. Move a membership's end date later (Back from hold) without reading the row's amount
create or replace function public.extend_membership_end(p_membership_id uuid, p_end_date date)
returns boolean language plpgsql security definer set search_path = public as $$
declare
  v_old date;
begin
  if coalesce(public.get_my_role(), '') not in ('company_admin', 'partner') or not public.staff_can('members') then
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

commit;

-- Check (read only):
--   select column_name from information_schema.columns where table_schema = 'public'
--     and ((table_name = 'profiles' and column_name = 'staff_permissions') or (table_name = 'companies' and column_name = 'partner_word'));
--     -- 2 rows
--   select tablename, policyname from pg_policies where schemaname = 'public' and policyname like 'iso % manager %' order by 1, 2;
--     -- 35 rows (fewer only if a table is missing; the notices say which)
--
-- As a test manager (an E2E partner of QA Gym with {"money": false, "leads": false}), in a transaction rolled back:
--   begin;
--   set local role authenticated;
--   select set_config('request.jwt.claims', '{"sub":"<E2E manager id>","role":"authenticated"}', true);
--   select public.staff_can('money'), public.staff_can('members');  -- false, true
--   select count(*) from public.memberships;                        -- 0
--   select count(*) from public.leads;                              -- 0
--   select count(*) from public.gym_membership_status();            -- the gym's rows (no amounts)
--   rollback;
--
-- Run on: Dev (nnxrmaiinbmxfwzefbwx) 8 Dec 2026 (step 5 re-run on dev 8 Dec for the "Ask the owner" wording). Mumbai (nptxjfvkqjuekgkspemu): run by Anand on 8 Dec 2026 after the Step 0 check (helpers as expected); 35 manager rules.
