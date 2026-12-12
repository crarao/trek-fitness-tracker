-- 1. Run in: Dev — project nnxrmaiinbmxfwzefbwx
--    SQL Editor: https://supabase.com/dashboard/project/nnxrmaiinbmxfwzefbwx/sql/new
-- 2. After testing on the dev link, run in: Mumbai (prod) — project nptxjfvkqjuekgkspemu
--    SQL Editor: https://supabase.com/dashboard/project/nptxjfvkqjuekgkspemu/sql/new
-- Check the project ref in the address bar before running.
--
-- The owner's title in the header (12 Dec 2026; lib/company-type.ts ownerWord).
--   companies.owner_word (text, null = the default): what the owner's header says after the dojo / gym name,
--   e.g. "DSSKA · Master". Default when empty: "Master" for an individual karate master (Company type Individual
--   coach + Business type Martial arts), "Owner" for everyone else. Super admin sets it in Companies → Edit (and on
--   Create company); owners can't change it (protect_company_columns already refuses every column but the logo /
--   banner for them). Members of the company read it with the rest of their company row; logged-out users can't
--   (their column grant lists only the branding columns).
--
-- Additive only: one new nullable column and its check, and client_setting() re-created with one changed default
-- (below). Nothing is dropped or deleted.

alter table public.companies add column if not exists owner_word text;
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'companies_owner_word_check') then
    alter table public.companies add constraint companies_owner_word_check
      check (owner_word is null or char_length(owner_word) between 2 and 20);
  end if;
end $$;

-- Client app default for an individual karate master (lib/clientSettings.ts defaultClientSettings): a solo dojo has
-- no plans, so "Mark plan days done" (client_can_log_sessions) defaults to off there, like gyms and dojos. Other
-- individual coaches keep it on. Same function as db/2026-11-19-client-view.md Step 1, only that one line changed;
-- a value stored in companies.client_settings still wins (Super Admin stores every switch when it saves them).
create or replace function public.client_setting(p_key text)
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(
    case c.client_settings ->> p_key when 'true' then true when 'false' then false end,
    case p_key
      when 'client_login' then false
      when 'self_training_enabled' then false
      when 'client_can_log_sessions' then coalesce(c.company_type, 'gym') = 'coach' and coalesce(c.business_type, '') <> 'martial_arts'
      else true
    end
  )
  from profiles p join companies c on c.id = p.company_id
  where p.id = auth.uid();
$$;
revoke all on function public.client_setting(text) from public, anon;
grant execute on function public.client_setting(text) to authenticated;

-- Check: one row, owner_word | text
select column_name, data_type from information_schema.columns
where table_schema = 'public' and table_name = 'companies' and column_name = 'owner_word';
-- Check: true
select pg_get_functiondef('public.client_setting(text)'::regprocedure) like '%martial_arts%' as solo_dojo_default;

-- Run on: Dev (nnxrmaiinbmxfwzefbwx) 12 Dec 2026 by Anand. Mumbai (nptxjfvkqjuekgkspemu) 12 Dec 2026 by Anand (checked: 4 columns, solo dojo default, 2 branch rules, limit trigger).
