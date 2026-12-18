-- 1. Run in: **Dev** — project nnxrmaiinbmxfwzefbwx
--    https://supabase.com/dashboard/project/nnxrmaiinbmxfwzefbwx/sql/new
-- 2. After testing on the dev link, run in: **Mumbai (prod)** — project nptxjfvkqjuekgkspemu
--    https://supabase.com/dashboard/project/nptxjfvkqjuekgkspemu/sql/new
-- Check the project ref in the address bar before running.
--
-- 17 Dec 2026 — Starter plan templates (3-week programmes). A coach picks a starter programme on a client's
-- Plans tab, it fills the client's next 3 weeks (copied into ordinary weekly_plans rows), and they tweak it.
-- Rules and content: lib/plan-templates.ts. Seed the four global templates with `npm run seed:templates`
-- (scripts/seed-plan-templates.ts) AFTER this file has run.
--
-- What it does (additive only: no DROP, no DELETE, no TRUNCATE — CLAUDE.md Rule #1):
--   * table plan_templates: one programme. company_id null = global (made by super admin / the seed script);
--     set = that gym's own template ("Save as my gym's template"). Turned off with archived, never deleted.
--   * table plan_template_days: one training day of one week of a template (week_no 1…weeks, day_no
--     1…days_per_week), its exercises as jsonb in the same shape plans use (lib/plan-structure.ts
--     PlanExercise: exercise_id, name, sets, reps, rest, note). No weights: the first session sets the baseline.
--   * Applying a template never touches these tables: the days are copied into weekly_plans, so editing a
--     client's plan never changes the template.
--
-- Who can do what (RLS, same helpers as every other table):
--   * read: owner, partners and coaches read the global templates and their gym's own; super admin all.
--     Clients and logged-out visitors: nothing.
--   * add / edit: global templates super admin only. A gym's own: owner, partners (with the training switch)
--     and coaches of that gym. A template can't be moved to another gym or made global by a gym login.
--   * delete: nobody (Rule #1). Archive instead.

begin;

create table if not exists public.plan_templates (
  id uuid primary key default gen_random_uuid(),
  company_id uuid references public.companies(id),
  name text not null,
  level text not null default 'beginner',
  days_per_week smallint not null,
  weeks smallint not null default 3,
  notes text,
  archived boolean not null default false,
  created_by uuid references public.profiles(id) default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint plan_templates_name_check check (char_length(btrim(name)) between 2 and 80),
  constraint plan_templates_level_check check (level in ('beginner', 'intermediate')),
  constraint plan_templates_days_check check (days_per_week between 1 and 7),
  constraint plan_templates_weeks_check check (weeks between 1 and 12),
  constraint plan_templates_notes_check check (notes is null or char_length(notes) <= 400)
);
-- One template per name: among the global ones, and within one gym (case-insensitive, spaces trimmed).
-- The seed script finds the global templates by name, so re-running it updates them instead of adding copies.
create unique index if not exists plan_templates_global_name on public.plan_templates (lower(btrim(name))) where company_id is null;
create unique index if not exists plan_templates_company_name on public.plan_templates (company_id, lower(btrim(name))) where company_id is not null;

create table if not exists public.plan_template_days (
  id uuid primary key default gen_random_uuid(),
  template_id uuid not null references public.plan_templates(id),
  week_no smallint not null,
  day_no smallint not null,
  title text not null default '',
  exercises jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint plan_template_days_week_check check (week_no between 1 and 12),
  constraint plan_template_days_day_check check (day_no between 1 and 7),
  constraint plan_template_days_title_check check (char_length(title) <= 60),
  constraint plan_template_days_exercises_check check (jsonb_typeof(exercises) = 'array' and jsonb_array_length(exercises) <= 30),
  unique (template_id, week_no, day_no)
);

-- updated_at kept current
create or replace function public.touch_plan_template()
returns trigger language plpgsql set search_path = public as $$
begin
  new.updated_at := now();
  return new;
end $$;
create or replace trigger touch_plan_templates before update on public.plan_templates
  for each row execute function public.touch_plan_template();
create or replace trigger touch_plan_template_days before update on public.plan_template_days
  for each row execute function public.touch_plan_template();

-- A template a gym login may write: its own gym's, never a global one (true for super admin)
create or replace function public.can_write_plan_template(p_company_id uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select case
    when public.get_my_role() = 'super_admin' then true
    when p_company_id is null then false
    else public.get_my_role() in ('company_admin', 'partner', 'coach')
      and p_company_id = public.get_my_company_id()
      and public.staff_can('training')
  end;
$$;
revoke all on function public.can_write_plan_template(uuid) from public, anon;
grant execute on function public.can_write_plan_template(uuid) to authenticated;

-- A template a login may read: global or their gym's (staff only); super admin all
create or replace function public.can_read_plan_template(p_company_id uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select case
    when public.get_my_role() = 'super_admin' then true
    when public.get_my_role() in ('company_admin', 'partner', 'coach')
      then p_company_id is null or p_company_id = public.get_my_company_id()
    else false
  end;
$$;
revoke all on function public.can_read_plan_template(uuid) from public, anon;
grant execute on function public.can_read_plan_template(uuid) to authenticated;

-- RLS: on, four rules + the restrictive active rule per table, explicit grants (never anon)
alter table public.plan_templates enable row level security;
alter table public.plan_template_days enable row level security;

do $$ begin
  -- plan_templates
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'plan_templates' and policyname = 'iso plan_templates select') then
    create policy "iso plan_templates select" on public.plan_templates for select to authenticated
      using (public.can_read_plan_template(company_id));
  end if;
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'plan_templates' and policyname = 'iso plan_templates insert') then
    create policy "iso plan_templates insert" on public.plan_templates for insert to authenticated
      with check (public.can_write_plan_template(company_id));
  end if;
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'plan_templates' and policyname = 'iso plan_templates update') then
    create policy "iso plan_templates update" on public.plan_templates for update to authenticated
      using (public.can_write_plan_template(company_id))
      with check (public.can_write_plan_template(company_id));
  end if;
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'plan_templates' and policyname = 'iso plan_templates delete') then
    create policy "iso plan_templates delete" on public.plan_templates for delete to authenticated using (false);
  end if;
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'plan_templates' and policyname = 'iso plan_templates active') then
    create policy "iso plan_templates active" on public.plan_templates as restrictive for all to authenticated
      using ((select public.is_active_login())) with check ((select public.is_active_login()));
  end if;

  -- plan_template_days: through the parent template
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'plan_template_days' and policyname = 'iso plan_template_days select') then
    create policy "iso plan_template_days select" on public.plan_template_days for select to authenticated
      using (exists (select 1 from public.plan_templates t where t.id = plan_template_days.template_id
                     and public.can_read_plan_template(t.company_id)));
  end if;
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'plan_template_days' and policyname = 'iso plan_template_days insert') then
    create policy "iso plan_template_days insert" on public.plan_template_days for insert to authenticated
      with check (exists (select 1 from public.plan_templates t where t.id = plan_template_days.template_id
                          and public.can_write_plan_template(t.company_id)));
  end if;
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'plan_template_days' and policyname = 'iso plan_template_days update') then
    create policy "iso plan_template_days update" on public.plan_template_days for update to authenticated
      using (exists (select 1 from public.plan_templates t where t.id = plan_template_days.template_id
                     and public.can_write_plan_template(t.company_id)))
      with check (exists (select 1 from public.plan_templates t where t.id = plan_template_days.template_id
                          and public.can_write_plan_template(t.company_id)));
  end if;
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'plan_template_days' and policyname = 'iso plan_template_days delete') then
    create policy "iso plan_template_days delete" on public.plan_template_days for delete to authenticated using (false);
  end if;
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'plan_template_days' and policyname = 'iso plan_template_days active') then
    create policy "iso plan_template_days active" on public.plan_template_days as restrictive for all to authenticated
      using ((select public.is_active_login())) with check ((select public.is_active_login()));
  end if;
end $$;

-- A gym login can't move a template to another gym or make it global: company_id never changes on edit
-- (super admin excepted), and template_id of a day never changes.
create or replace function public.protect_plan_template_columns()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null or public.get_my_role() = 'super_admin' then return new; end if;
  if tg_table_name = 'plan_templates' then
    new.company_id := old.company_id;
    new.created_by := old.created_by;
  else
    new.template_id := old.template_id;
  end if;
  return new;
end $$;
revoke execute on function public.protect_plan_template_columns() from public, anon, authenticated;
create or replace trigger protect_plan_templates before update on public.plan_templates
  for each row execute function public.protect_plan_template_columns();
create or replace trigger protect_plan_template_days before update on public.plan_template_days
  for each row execute function public.protect_plan_template_columns();

-- Grants: read, add, update. No delete. Logged-out: nothing.
revoke all on public.plan_templates from anon, authenticated;
revoke all on public.plan_template_days from anon, authenticated;
grant select, insert, update on public.plan_templates to authenticated;
grant select, insert, update on public.plan_template_days to authenticated;

commit;

-- ---------------------------------------------------------------------------------------------
-- Checks (read-only)
-- ---------------------------------------------------------------------------------------------
-- Expect 10 rows: select, insert, update, delete, active for each table
-- select tablename, policyname, permissive, cmd from pg_policies
--   where tablename in ('plan_templates', 'plan_template_days') order by tablename, policyname;
--
-- After `npm run seed:templates` (dev): expect 4 rows, 9 / 12 / 15 / 12 days
-- select t.name, t.level, t.days_per_week, t.weeks, count(d.id) as days
--   from plan_templates t left join plan_template_days d on d.template_id = t.id
--   where t.company_id is null group by t.id order by t.name;
--
-- Test on the dev link (QA Gym): see "Verify" in the PR description.
--
-- Run in: dev (nnxrmaiinbmxfwzefbwx) 17 Dec 2026; Mumbai (nptxjfvkqjuekgkspemu) 18 Dec 2026. Checks matched on both.
-- The four global templates (with starting weights, lib/plan-templates.ts STARTING_KG) were loaded on dev 17 Dec
-- and on Mumbai 18 Dec by SQL generated from starterDays() (same rows as `npm run seed:templates`):
-- 9 / 12 / 15 / 12 days, 63 / 96 / 105 / 87 exercises, 30 / 66 / 63 / 54 with a weight, every exercise linked.
