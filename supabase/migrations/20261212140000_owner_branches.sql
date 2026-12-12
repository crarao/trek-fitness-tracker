-- 1. Run in: **Dev** — project nnxrmaiinbmxfwzefbwx
--    https://supabase.com/dashboard/project/nnxrmaiinbmxfwzefbwx/sql/new
-- 2. After testing on the dev link, run in: **Mumbai (prod)** — project nptxjfvkqjuekgkspemu
--    https://supabase.com/dashboard/project/nptxjfvkqjuekgkspemu/sql/new
-- Check the project ref in the address bar before running.
--
-- 12 Dec 2026 — Owner can add branches (+ branch limit), per company (super admin switch).
-- Decided 12 Dec (Anand): solo coaches / dojos are charged by number of students, so a branch costs nothing extra
-- and the owner may add their own venues. Gyms priced per branch keep the 3 Nov rule (super admin only).
--
-- What it does (no DROP, no DELETE, no TRUNCATE — CLAUDE.md Rule #1; the two rules are changed in place):
--   * companies.owner_branches_enabled (bool, default false) — the switch. Off = exactly as today.
--   * companies.branch_limit (int, null = no limit) — most ACTIVE branches the owner may have. Archived ones
--     don't count. Only the owner is held to it; super admin can always add.
--   * owner_manages_branches(company) — true for the owner (company_admin, not partners / senseis) of that company
--     when the switch is on.
--   * "iso branches insert" / "iso branches update": super admin, or owner_manages_branches(company_id).
--   * trigger enforce_branch_limit: an owner adding a branch, or restoring an archived one, past the limit is
--     refused with a plain message. Renames and archiving are never blocked.
-- Owners can't change the two new columns themselves: protect_company_columns already refuses any company
-- column but logo / banner for non super admins.

begin;

alter table public.companies add column if not exists owner_branches_enabled boolean not null default false;
alter table public.companies add column if not exists branch_limit integer;
do $$ begin
  alter table public.companies add constraint companies_branch_limit_check check (branch_limit is null or branch_limit >= 0);
exception when duplicate_object then null; end $$;

create or replace function public.owner_manages_branches(p_company uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((
    select (select public.get_my_role()) = 'company_admin'
       and p_company = (select public.get_my_company_id())
       and c.owner_branches_enabled
    from public.companies c where c.id = p_company
  ), false)
$$;
revoke all on function public.owner_manages_branches(uuid) from public, anon;
grant execute on function public.owner_manages_branches(uuid) to authenticated;

alter policy "iso branches insert" on public.branches
  with check ((select public.get_my_role()) = 'super_admin' or public.owner_manages_branches(company_id));

alter policy "iso branches update" on public.branches
  using ((select public.get_my_role()) = 'super_admin' or public.owner_manages_branches(company_id))
  with check ((select public.get_my_role()) = 'super_admin' or public.owner_manages_branches(company_id));

create or replace function public.enforce_branch_limit()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_limit integer;
  v_active integer;
begin
  if auth.uid() is null then return new; end if;                          -- server / SQL editor
  if public.get_my_role() = 'super_admin' then return new; end if;        -- CoachBoard can always add
  if new.is_archived then return new; end if;                             -- archiving is never blocked
  if tg_op = 'UPDATE' and not old.is_archived then return new; end if;    -- a rename of an active branch
  select branch_limit into v_limit from public.companies where id = new.company_id;
  if v_limit is null then return new; end if;
  select count(*) into v_active from public.branches
    where company_id = new.company_id and not is_archived and id <> new.id;
  if v_active >= v_limit then
    raise exception 'Your plan allows % active branch%. Contact CoachBoard to add more.',
      v_limit, case when v_limit = 1 then '' else 'es' end;
  end if;
  return new;
end $$;

create or replace trigger enforce_branch_limit before insert or update on public.branches
  for each row execute function public.enforce_branch_limit();

commit;

-- Check:
--   select column_name, data_type, column_default from information_schema.columns
--   where table_schema = 'public' and table_name = 'companies' and column_name in ('owner_branches_enabled', 'branch_limit');
--   → 2 rows (boolean default false; integer, no default)
--   select policyname, with_check from pg_policies where tablename = 'branches' and policyname in ('iso branches insert', 'iso branches update');
--   → both mention owner_manages_branches
--
-- Run on: Dev (nnxrmaiinbmxfwzefbwx) 12 Dec 2026 by Anand. Mumbai (nptxjfvkqjuekgkspemu) 12 Dec 2026 by Anand (checked: 4 columns, solo dojo default, 2 branch rules, limit trigger).
