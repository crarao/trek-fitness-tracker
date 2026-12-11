-- 1. Run in: Dev — project nnxrmaiinbmxfwzefbwx
--    SQL Editor: https://supabase.com/dashboard/project/nnxrmaiinbmxfwzefbwx/sql/new
-- 2. After testing on the dev link, run in: Mumbai (prod) — project nptxjfvkqjuekgkspemu
--    SQL Editor: https://supabase.com/dashboard/project/nptxjfvkqjuekgkspemu/sql/new
-- Check the project ref in the address bar before running.
--
-- Deactivated company (companies.is_active = false, Super Admin → Companies → Deactivate): every login of it
-- (owner, managers, coaches, clients) gets nothing from the database, even with a token taken straight from
-- Supabase Auth. The app already locks them out (proxy.ts ?off=company, getCaller 403, login page; 11 Dec).
-- Same three helpers as 20261208120000_manager_permissions.sql, plus one rule: the company is not inactive.
-- Every RLS table already uses them (iso <table> active = is_active_login(); scoping = get_my_company_id()).
-- Super admin is never affected. Activate = everything back on the next request. Nothing is deleted.
-- An inactive company's login may still read its own profiles row (same exception as archived logins).

create or replace function public.is_active_login()
returns boolean language sql stable security definer set search_path = public as $$
  select not exists (
    select 1 from profiles p
    left join companies c on c.id = p.company_id
    where p.id = auth.uid()
      and (
        (p.role in ('client', 'coach', 'partner') and p.archived_at is not null)
        or (p.role <> 'super_admin' and c.is_active is false)
      )
  );
$$;

create or replace function public.get_my_role()
returns text language sql stable security definer set search_path = public as $$
  select p.role from profiles p
  left join companies c on c.id = p.company_id
  where p.id = auth.uid()
    and not (p.role in ('client', 'coach', 'partner') and p.archived_at is not null)
    and not (p.role <> 'super_admin' and c.is_active is false)
  limit 1;
$$;

create or replace function public.get_my_company_id()
returns uuid language sql stable security definer set search_path = public as $$
  select p.company_id from profiles p
  left join companies c on c.id = p.company_id
  where p.id = auth.uid()
    and not (p.role in ('client', 'coach', 'partner') and p.archived_at is not null)
    and not (p.role <> 'super_admin' and c.is_active is false)
  limit 1;
$$;

-- Check: all three should say true
select proname, pg_get_functiondef(oid) like '%is_active is false%' as has_company_check
from pg_proc
where proname in ('is_active_login', 'get_my_role', 'get_my_company_id') and pronamespace = 'public'::regnamespace;

-- Run on: Dev (nnxrmaiinbmxfwzefbwx) 11 Dec 2026 and Mumbai (nptxjfvkqjuekgkspemu) 11 Dec 2026 by Anand;
-- the check returned 3 rows, all true, on both.
