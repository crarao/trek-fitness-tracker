-- 1. Run in: **Dev** — project nnxrmaiinbmxfwzefbwx
--    https://supabase.com/dashboard/project/nnxrmaiinbmxfwzefbwx/sql/new
-- 2. After testing on the dev link, run in: **Mumbai (prod)** — project nptxjfvkqjuekgkspemu
--    https://supabase.com/dashboard/project/nptxjfvkqjuekgkspemu/sql/new
-- Check the project ref in the address bar before running.
--
-- 28 Dec 2026 — Parent form for dojos (ROADMAP #146). A parent opens the dojo's link or QR code (/join/<code>, no
-- login), fills in a new student's details, and the form waits until the dojo approves it.
--
-- What it does (additive only: no DROP, no DELETE, no TRUNCATE — CLAUDE.md Rule #1):
--   * join_links: a dojo's form links. One current link per dojo (replaced_at null); "Make a new link" sets
--     replaced_at on the old one, so it stops working. is_on = the dojo's on / off switch.
--   * join_requests: one row per student sent. form_id = one sending (brothers / sisters share it); a second tap on
--     Send can't save it twice (unique form_id + position). status waiting → approved / declined (step 2).
--     A waiting form is not a student: it never counts toward the limits or billing.
--
-- Who can do what (RLS):
--   * read: owner / partners with the "members" switch, their own dojo's; super admin all.
--     Senseis, students and logged-out visitors: nothing (the public page goes through the server).
--   * add / edit: nobody from the browser. /api/join (parents) and /api/parent-form (the dojo) check and write.
--   * delete: nobody. The rows go with their company, or with the student they became (cascade), so deleting a
--     student from the app doesn't leave the child's details behind.

begin;

create table if not exists public.join_links (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  code text not null unique,
  is_on boolean not null default true,
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  replaced_at timestamptz,
  constraint join_links_code_check check (code ~ '^[a-z0-9]{8}$')
);
create unique index if not exists join_links_one_current on public.join_links (company_id) where replaced_at is null;

create table if not exists public.join_requests (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  link_id uuid references public.join_links(id) on delete set null,
  form_id uuid not null,
  position smallint not null default 0,
  for_self boolean not null default false,
  full_name text not null,
  date_of_birth date not null,
  gender text,
  medical_conditions text,          -- null = the parent ticked "None"
  phone text,                       -- an adult student's own (+<code><digits>)
  guardian_name text,
  guardian_phone text,
  guardian_relation text,
  branch_id uuid references public.branches(id) on delete set null,
  batch_id uuid references public.batches(id) on delete set null,   -- null = not sure
  already_training boolean not null default false,
  rank_id uuid references public.belt_ranks(id) on delete set null, -- what the parent says; the dojo decides
  belt_since date,
  joined_on date,
  consent_at timestamptz not null default now(),
  status text not null default 'waiting',
  decided_by uuid references public.profiles(id) on delete set null,
  decided_at timestamptz,
  profile_id uuid references public.profiles(id) on delete cascade,
  created_at timestamptz not null default now(),
  constraint join_requests_once unique (form_id, position),
  constraint join_requests_status_check check (status in ('waiting', 'approved', 'declined')),
  constraint join_requests_name_check check (char_length(full_name) between 1 and 100),
  constraint join_requests_gender_check check (gender is null or gender in ('Male', 'Female', 'Other')),
  constraint join_requests_medical_check check (medical_conditions is null or char_length(medical_conditions) <= 500),
  constraint join_requests_guardian_check check (guardian_name is null or char_length(guardian_name) <= 100),
  constraint join_requests_relation_check check (guardian_relation is null or guardian_relation in ('Mother', 'Father', 'Guardian')),
  constraint join_requests_contact_check check ((for_self and phone is not null) or (not for_self and guardian_phone is not null))
);
create index if not exists join_requests_company on public.join_requests (company_id, status, created_at desc);
create index if not exists join_requests_profile on public.join_requests (profile_id) where profile_id is not null;

alter table public.join_links enable row level security;
alter table public.join_requests enable row level security;

-- Each rule created only if missing (the file can be run twice; nothing is dropped)
do $$
declare t text;
begin
  foreach t in array array['join_links', 'join_requests'] loop
    if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = t and policyname = 'iso ' || t || ' select') then
      execute format($p$create policy %I on public.%I for select to authenticated
        using ((select public.get_my_role()) = 'super_admin'
          or ((select public.get_my_role()) in ('company_admin', 'partner')
              and company_id = (select public.get_my_company_id())
              and (select public.staff_can('members'))))$p$, 'iso ' || t || ' select', t);
    end if;
    if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = t and policyname = 'iso ' || t || ' insert') then
      execute format('create policy %I on public.%I for insert to authenticated with check (false)', 'iso ' || t || ' insert', t);
    end if;
    if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = t and policyname = 'iso ' || t || ' update') then
      execute format('create policy %I on public.%I for update to authenticated using (false) with check (false)', 'iso ' || t || ' update', t);
    end if;
    if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = t and policyname = 'iso ' || t || ' delete') then
      execute format('create policy %I on public.%I for delete to authenticated using (false)', 'iso ' || t || ' delete', t);
    end if;
    if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = t and policyname = 'iso ' || t || ' active') then
      execute format($p$create policy %I on public.%I as restrictive for all to authenticated
        using ((select public.is_active_login())) with check ((select public.is_active_login()))$p$, 'iso ' || t || ' active', t);
    end if;
  end loop;
end $$;

revoke all on public.join_links, public.join_requests from anon, authenticated;
grant select on public.join_links, public.join_requests to authenticated;
grant select, insert, update, delete on public.join_links, public.join_requests to service_role;

commit;

-- Checks (read-only). Expect 10 rows: 5 rules on each table
-- select tablename, policyname, permissive, cmd from pg_policies where tablename in ('join_links', 'join_requests') order by 1, 2;
-- Expect 2 rows, both SELECT only
-- select table_name, privilege_type from information_schema.role_table_grants
--   where grantee = 'authenticated' and table_name in ('join_links', 'join_requests');
--
-- Run in: Dev 28 Dec 2026 (by Anand). Mumbai 28 Dec 2026 (by Anand).
