-- 1. Run in: **Dev** — project nnxrmaiinbmxfwzefbwx
--    https://supabase.com/dashboard/project/nnxrmaiinbmxfwzefbwx/sql/new
-- 2. After testing on the dev link, run in: **Mumbai (prod)** — project nptxjfvkqjuekgkspemu
--    https://supabase.com/dashboard/project/nptxjfvkqjuekgkspemu/sql/new
-- Check the project ref in the address bar before running.
--
-- 29 Dec 2026 — A PT client who ticks an exercise done saves the plan's weights with it (ROADMAP #152).
--
-- What it does (additive only: no DROP, no DELETE, no TRUNCATE — CLAUDE.md Rule #1):
--   1. exercise_logs.as_planned (default false): true = the plan's numbers, saved by the client's own tick and
--      not checked by the coach yet. Every row there is today stays false.
--   2. A PT client may ADD such rows: only as_planned = true, only on a session they logged themselves, only when
--      their gym lets clients mark plan days done. Self-training members and staff: as before.
--   3. A PT client may never CHANGE weights (new restrictive update rule): only the coach corrects them.
-- The app works before this file has run: the workout is saved as today, without weights.

begin;

alter table public.exercise_logs add column if not exists as_planned boolean not null default false;

alter policy "iso exercise_logs self training" on public.exercise_logs
  with check (
    (select public.get_my_role()) is distinct from 'client'
    or (select public.is_self_training_client())
    or (
      as_planned
      and logged_by = (select auth.uid())
      and (select public.client_setting('client_login'))
      and (select public.client_setting('client_can_log_sessions'))
      and exists (select 1 from public.logged_sessions s
                  where s.id = exercise_logs.session_id and s.client_id = (select auth.uid())
                    and s.logged_by = (select auth.uid()))
    )
  );

create policy "iso exercise_logs staff corrects" on public.exercise_logs
  as restrictive for update to authenticated
  using (
    (select public.get_my_role()) is distinct from 'client'
    or (select public.is_self_training_client())
  )
  with check (
    (select public.get_my_role()) is distinct from 'client'
    or (select public.is_self_training_client())
  );

commit;

-- Check (read-only): as_planned | boolean | false, then 2 rules (INSERT, UPDATE), both RESTRICTIVE
select column_name, data_type, column_default from information_schema.columns
where table_schema = 'public' and table_name = 'exercise_logs' and column_name = 'as_planned';
select policyname, cmd, permissive from pg_policies
where schemaname = 'public' and tablename = 'exercise_logs'
  and policyname in ('iso exercise_logs self training', 'iso exercise_logs staff corrects');

-- Run in: Dev (nnxrmaiinbmxfwzefbwx) 29 Dec 2026 by Anand (checked: column + 2 rules). Mumbai (nptxjfvkqjuekgkspemu) 29 Dec 2026 by Anand (same checks).
