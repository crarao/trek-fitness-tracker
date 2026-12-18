-- 1. Run in: **Dev** — project nnxrmaiinbmxfwzefbwx
--    https://supabase.com/dashboard/project/nnxrmaiinbmxfwzefbwx/sql/new
-- 2. After testing on the dev link, run in: **Mumbai (prod)** — project nptxjfvkqjuekgkspemu
--    https://supabase.com/dashboard/project/nptxjfvkqjuekgkspemu/sql/new
-- Check the project ref in the address bar before running.
--
-- 17 Dec 2026 — Coach profile + "Your coach" block on reports (Infiniti Fitness demo).
-- Coaches push back on logging because there is nothing in it for them. A profile that promotes the coach
-- (public page <gym>.getcoachboard.com/coaches/<handle>) and their name on every client report give them a reason.
--
-- What it does (additive only: no DROP, no DELETE, no TRUNCATE — CLAUDE.md Rule #1):
--   * table coach_profiles: one row per coach login (role 'coach'). Handle unique per gym, made by the server
--     from the name. The photo is the existing profiles.photo_url (Staff photos, /api/staff-photo): no new bucket.
--   * companies.logo_needs_dark_bg (bool, default false): super admin switch. On = the report header and the
--     public page draw the logo on a dark rounded strip (white-on-black logos). Owners can't change it:
--     protect_company_columns already refuses any company column but logo / banner for non super admins.
--
-- Who can do what (RLS, same helpers as every other table):
--   * read: the coach their own row; owner / partners (with the coaches switch) their gym's rows; super admin all.
--     Clients, other coaches and logged-out visitors: nothing. The public page and the report block read
--     through the server (lib/coach-profile-server.ts) and get only the public fields.
--   * add / edit: super admin only from the browser. A coach edits their own row through /api/coach-profile
--     (server key), which checks it is their own, validates the fields and keeps the handle; the browser
--     can't write a row directly, so nobody can take another coach's handle or move a row to another gym.
--   * delete: nobody (Rule #1). A turned-off coach's page simply stops showing (the server checks archived_at).

begin;

create table if not exists public.coach_profiles (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null unique references public.profiles(id),
  company_id uuid not null references public.companies(id),
  handle text not null,
  tagline text,
  categories text[] not null default '{}',
  years_coaching integer,
  languages text,
  bio text,
  certifications text[] not null default '{}',
  instagram text,
  show_sessions boolean not null default true,
  show_clients boolean not null default true,
  show_months boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint coach_profiles_handle_check check (handle ~ '^[a-z0-9]([a-z0-9-]{0,28}[a-z0-9])?$'),
  constraint coach_profiles_tagline_check check (tagline is null or char_length(tagline) <= 60),
  constraint coach_profiles_bio_check check (bio is null or char_length(bio) <= 400),
  constraint coach_profiles_categories_check check (cardinality(categories) <= 4),
  constraint coach_profiles_certifications_check check (cardinality(certifications) <= 8),
  constraint coach_profiles_years_check check (years_coaching is null or (years_coaching >= 0 and years_coaching <= 60)),
  constraint coach_profiles_languages_check check (languages is null or char_length(languages) <= 80),
  constraint coach_profiles_instagram_check check (instagram is null or char_length(instagram) <= 60)
);
create unique index if not exists coach_profiles_company_handle on public.coach_profiles (company_id, handle);

-- updated_at kept current
create or replace function public.touch_coach_profile()
returns trigger language plpgsql set search_path = public as $$
begin
  new.updated_at := now();
  return new;
end $$;
create or replace trigger touch_coach_profile before update on public.coach_profiles
  for each row execute function public.touch_coach_profile();

-- Logo on a dark strip (super admin, Companies → Edit → Branding)
alter table public.companies add column if not exists logo_needs_dark_bg boolean not null default false;

-- RLS: on, four rules + the restrictive active rule, explicit grants (never anon)
alter table public.coach_profiles enable row level security;

-- Each rule created only if missing (the file can be run twice; nothing is dropped)
do $$ begin
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'coach_profiles' and policyname = 'iso coach_profiles select') then
    create policy "iso coach_profiles select" on public.coach_profiles for select to authenticated
      using ((select public.get_my_role()) = 'super_admin'
        or user_id = (select auth.uid())
        or ((select public.get_my_role()) in ('company_admin', 'partner')
            and company_id = (select public.get_my_company_id())
            and (select public.staff_can('coaches'))));
  end if;
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'coach_profiles' and policyname = 'iso coach_profiles insert') then
    create policy "iso coach_profiles insert" on public.coach_profiles for insert to authenticated
      with check ((select public.get_my_role()) = 'super_admin');
  end if;
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'coach_profiles' and policyname = 'iso coach_profiles update') then
    create policy "iso coach_profiles update" on public.coach_profiles for update to authenticated
      using ((select public.get_my_role()) = 'super_admin')
      with check ((select public.get_my_role()) = 'super_admin');
  end if;
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'coach_profiles' and policyname = 'iso coach_profiles delete') then
    create policy "iso coach_profiles delete" on public.coach_profiles for delete to authenticated using (false);
  end if;
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'coach_profiles' and policyname = 'iso coach_profiles active') then
    create policy "iso coach_profiles active" on public.coach_profiles as restrictive for all to authenticated
      using ((select public.is_active_login())) with check ((select public.is_active_login()));
  end if;
end $$;

-- Grants: read, add, update. No delete. Logged-out: nothing.
revoke all on public.coach_profiles from anon, authenticated;
grant select, insert, update on public.coach_profiles to authenticated;

commit;

-- ---------------------------------------------------------------------------------------------
-- Checks (read-only)
-- ---------------------------------------------------------------------------------------------
-- Expect 5 rows: select, insert, update, delete, active
-- select policyname, permissive, cmd from pg_policies where tablename = 'coach_profiles' order by policyname;
-- Expect one row: logo_needs_dark_bg | boolean | false
-- select column_name, data_type, column_default from information_schema.columns
--   where table_schema = 'public' and table_name = 'companies' and column_name = 'logo_needs_dark_bg';
--
-- Test on the dev link (QA Gym):
--   0. Super admin → Companies → QA Gym → Edit: Staff photos on; Logo & banner → Logo needs dark background (needs a logo).
--   1. Log in as the QA Gym coach → My profile: fill it in, pick 4 categories (a 5th won't add), photo, Save.
--   2. Preview: numbers under their floor are hidden. Open public page: /coaches/<handle>?company=qagym, logged out too.
--   3. Owner → ⋯ → Coaches → Profile: the same page, read only.
--   4. A PT client whose primary coach is that coach → Share progress → PDF: "Your coach" block, address written out,
--      sign-off with the coach's name; the logo on a dark strip in the header.
--
-- Run in: dev (nnxrmaiinbmxfwzefbwx) 17 Dec 2026 (table and column confirmed there 18 Dec); Mumbai (nptxjfvkqjuekgkspemu) 18 Dec 2026.
-- Checks matched on Mumbai: 5 rules, logo_needs_dark_bg boolean default false.
