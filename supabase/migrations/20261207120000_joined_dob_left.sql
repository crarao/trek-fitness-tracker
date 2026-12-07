-- 1. Run in: Dev — project nnxrmaiinbmxfwzefbwx
--    SQL Editor: https://supabase.com/dashboard/project/nnxrmaiinbmxfwzefbwx/sql/new
-- 2. After testing on the dev link, run in: Mumbai (prod) — project nptxjfvkqjuekgkspemu
--    SQL Editor: https://supabase.com/dashboard/project/nptxjfvkqjuekgkspemu/sql/new
-- Check the project ref in the address bar before running.
--
-- Joined on, date of birth, left on (7 Dec 2026; lib/member-dates.ts).
--   joined_on      date the member really joined (shown: header, profile, list). Empty = the record date (created_at).
--   date_of_birth  age is worked out from it (ageOf); required for dojos by the app and create-user.
--   left_on        past members (added already left, or archived with a date). Kept on Restore as history.
-- profiles.created_at stays the tracking date (attendance missed counts, Not seen, report months): unchanged.
--
-- Additive only (CLAUDE.md Rule #1): three new nullable columns, one new trigger function + trigger.
-- No backfill, no DROP, DELETE or TRUNCATE. protect_profile_columns() is left exactly as it is.
--
-- RLS: the profiles policies are row rules, not column rules ("iso profiles update": own row, owner / partners
-- their gym's clients, super admin all), so owners and partners can set the three columns with no policy change.
-- Clients may update their own row, so the trigger below stops a client (or coach) changing joined_on / left_on.
-- date_of_birth follows the same rule as age today: a client may change their own (the app shows it read-only).
--
-- Step 0 (read-only, run first): none of the three columns exist yet. Expect 0 rows.
--
--   select column_name from information_schema.columns
--    where table_schema = 'public' and table_name = 'profiles'
--      and column_name in ('joined_on', 'date_of_birth', 'left_on');

begin;

alter table public.profiles add column if not exists joined_on     date;
alter table public.profiles add column if not exists date_of_birth date;
alter table public.profiles add column if not exists left_on       date;

comment on column public.profiles.joined_on is
  'The day the member joined (shown to people). Empty = created_at. Tracking (attendance, Not seen) keeps created_at.';
comment on column public.profiles.date_of_birth is
  'Date of birth; age is worked out from it (lib/member-dates.ts ageOf). Required for dojos by the app.';
comment on column public.profiles.left_on is
  'The day a past member left (Add as past member, or Archive). Kept on Restore as history.';

-- Clients and coaches can't change Joined on / Left on (a separate trigger, like protect_self_training_flag)
create or replace function public.protect_member_dates()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then return new; end if;
  if public.get_my_role() in ('client', 'coach')
     and (new.joined_on is distinct from old.joined_on or new.left_on is distinct from old.left_on) then
    raise exception 'Not allowed to change the joined or left date';
  end if;
  return new;
end $$;
revoke execute on function public.protect_member_dates() from public, anon, authenticated;

create trigger protect_member_dates
  before update on public.profiles
  for each row execute function public.protect_member_dates();

commit;

-- ---------------------------------------------------------------------------------------------
-- Step 2 — checks (read-only)
-- ---------------------------------------------------------------------------------------------
-- select column_name, data_type, is_nullable from information_schema.columns
--  where table_schema = 'public' and table_name = 'profiles'
--    and column_name in ('joined_on', 'date_of_birth', 'left_on') order by column_name;
--  -- 3 rows: date, YES
-- select tgname from pg_trigger where tgname = 'protect_member_dates';  -- 1 row
--
-- Step 3 — test on dev (QA Gym, a new E2E member with a login; rolls back). Fill in the id.
-- begin;
-- set local role authenticated;
-- select set_config('request.jwt.claims', json_build_object('sub', '<CLIENT>', 'role', 'authenticated')::text, true);
-- update public.profiles set joined_on = '2020-01-01' where id = '<CLIENT>';   -- expect: "Not allowed to change the joined or left date"
-- rollback;
--
-- Undo (only with Anand's approval): make the trigger a no-op with create or replace … begin return new; end.
-- The columns stay (Rule #1).
--
-- Run log:
-- - Dev (nnxrmaiinbmxfwzefbwx): Step 1 run by Anand on 7 Dec 2026.
-- - Mumbai (nptxjfvkqjuekgkspemu): Step 1 run by Anand on 7 Dec 2026 (before the code reached main; the pages probe the columns).
