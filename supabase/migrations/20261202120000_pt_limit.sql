-- 1. Run in: Dev — project nnxrmaiinbmxfwzefbwx
--    SQL Editor: https://supabase.com/dashboard/project/nnxrmaiinbmxfwzefbwx/sql/new
-- 2. After testing on the dev link, run in: Mumbai (prod) — project nptxjfvkqjuekgkspemu
--    SQL Editor: https://supabase.com/dashboard/project/nptxjfvkqjuekgkspemu/sql/new
-- Check the project ref in the address bar before running.
--
-- PT limit enforced (2 Dec 2026, Anand: pricing is per PT clients, "up to 100 PT clients", whatever the branches).
-- companies.pt_limit (super admin, empty = no limit) was only shown on the dashboard ("12/100 PT"). From this file on
-- a client can't BECOME an active PT client of a gym that is at its limit:
--   - a new PT client (Add member, Convert lead: /api/create-user)
--   - a member switched to PT (client page → Edit, saved straight from the browser)
--   - an archived PT client restored (Restore, or a Renew that clears archived_at)
-- Rows that already are active PT clients are never blocked (edits, renewals), so a gym already over its limit keeps
-- everyone and only can't add more. Same message as the app (lib/pt-limit.ts ptLimitMessage).
-- Applies to everyone, super admin included (raise the limit instead), and to the server key.
--
-- Additive only (CLAUDE.md Rule #1): one new function and one new trigger. No DROP, DELETE or TRUNCATE.
--
-- Step 0 (read-only, run first): gyms already at or over their PT limit. They keep everyone; they just can't add
-- PT clients until the limit is raised. Raise any that should have room BEFORE Step 1.
--
--   select c.name, c.pt_limit, count(p.id) as active_pt
--   from public.companies c
--   left join public.profiles p on p.company_id = c.id and p.role = 'client' and p.archived_at is null
--     and p.client_type = 'pt'
--   where c.pt_limit is not null
--   group by c.id, c.name, c.pt_limit
--   having count(p.id) >= c.pt_limit
--   order by c.name;

-- ---------------------------------------------------------------------------------------------
-- Step 1
-- ---------------------------------------------------------------------------------------------
begin;

create or replace function public.enforce_pt_limit()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_limit integer;
  v_count integer;
begin
  -- Only when the row ends up an active PT client …
  if new.role is distinct from 'client' or new.client_type is distinct from 'pt' or new.archived_at is not null then
    return new;
  end if;
  -- … and wasn't one already in this gym (edits and renewals of an existing PT client pass)
  if tg_op = 'UPDATE' and old.role = 'client' and old.client_type = 'pt' and old.archived_at is null
     and old.company_id = new.company_id then
    return new;
  end if;
  select pt_limit into v_limit from companies where id = new.company_id;
  if v_limit is null then
    return new;
  end if;
  -- One gym at a time, so two adds at the same moment can't both take the last place
  perform pg_advisory_xact_lock(hashtext('pt_limit:' || new.company_id::text));
  select count(*) into v_count from profiles
   where company_id = new.company_id and role = 'client' and client_type = 'pt' and archived_at is null
     and id <> new.id;
  if v_count >= v_limit then
    raise exception 'PT limit reached (%). Contact CoachBoard to increase your limit.', v_limit
      using errcode = 'check_violation';
  end if;
  return new;
end $$;
revoke execute on function public.enforce_pt_limit() from public, anon, authenticated;

create trigger enforce_pt_limit
  before insert or update of client_type, archived_at, role, company_id on public.profiles
  for each row execute function public.enforce_pt_limit();

commit;

-- ---------------------------------------------------------------------------------------------
-- Step 2 — checks (read-only)
-- ---------------------------------------------------------------------------------------------
-- select tgname from pg_trigger where tgname = 'enforce_pt_limit';  -- 1 row
-- select proname, prosecdef from pg_proc where proname = 'enforce_pt_limit';  -- 1 row, true
--
-- Step 3 — test on dev (QA Gym, rolls back; changes nothing). Fill in the ids: <GYM> = QA Gym's id,
-- <MEMBER> = an active non-PT E2E member of QA Gym (never a seeded QA record; nothing is saved anyway).
-- begin;
-- update public.companies set pt_limit = (select count(*) from public.profiles
--   where company_id = '<GYM>' and role = 'client' and client_type = 'pt' and archived_at is null) where id = '<GYM>';
-- update public.profiles set client_type = 'pt' where id = '<MEMBER>';  -- expect: ERROR PT limit reached (N) …
-- rollback;
--
-- Undo (only with Anand's approval): make the function a no-op with create or replace … begin return new; end.
--
-- Run log:
-- - Dev (nnxrmaiinbmxfwzefbwx): Step 1 run by Anand on 2 Dec 2026 (a first attempt didn't create the trigger; re-run, Step 2
--   check 1 row). Tested on the PR #177 preview with a PT limit of 3 and 4 PT clients: Add PT member, Edit member -> PT
--   and Restore an archived PT client were all refused with the PT limit message.
-- - Mumbai (nptxjfvkqjuekgkspemu): Step 1 run by Anand on 2 Dec 2026, after the code shipped (PR #178). Step 0 before it: no gym
--   at its limit; DSSKA (dojo, 50) to be cleared, Fitloft Gym 10 -> 100, Giga Gym set to 100 in Super Admin. Check: function
--   and trigger both exist.
