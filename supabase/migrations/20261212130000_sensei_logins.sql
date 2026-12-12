-- 1. Run in: Dev — project nnxrmaiinbmxfwzefbwx
--    SQL Editor: https://supabase.com/dashboard/project/nnxrmaiinbmxfwzefbwx/sql/new
-- 2. After testing on the dev link, run in: Mumbai (prod) — project nptxjfvkqjuekgkspemu
--    SQL Editor: https://supabase.com/dashboard/project/nptxjfvkqjuekgkspemu/sql/new
-- Check the project ref in the address bar before running.
--
-- Sensei logins for an individual karate master (12 Dec 2026; lib/company-type.ts coachLoginsAllowed).
--   companies.sensei_logins_enabled (boolean, default false): Super Admin's switch for a solo dojo (Company type
--   Individual coach + Business type Martial arts). Off = the master works alone (no Senseis section, no sensei
--   logins). On = the master adds senseis like a dojo owner; they log in as role 'coach' with exactly a dojo
--   sensei's rights (the database rules never looked at company_type, so nothing else changes there).
--   Ignored for every other company (gyms and dojos always may have coaches / senseis; other individual coaches never).
--   Owners can't change it (protect_company_columns refuses every column but the logo / banner for them).
--
-- Additive only: one new column with a default. Nothing is dropped, changed or deleted.

alter table public.companies add column if not exists sensei_logins_enabled boolean not null default false;

-- Check: one row, sensei_logins_enabled | boolean | false
select column_name, data_type, column_default from information_schema.columns
where table_schema = 'public' and table_name = 'companies' and column_name = 'sensei_logins_enabled';

-- Run on: Dev (nnxrmaiinbmxfwzefbwx) 12 Dec 2026 by Anand. Mumbai (nptxjfvkqjuekgkspemu) 12 Dec 2026 by Anand (checked: 4 columns, solo dojo default, 2 branch rules, limit trigger).
