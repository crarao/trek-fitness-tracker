-- 1. Run in: **Dev** — project nnxrmaiinbmxfwzefbwx
--    https://supabase.com/dashboard/project/nnxrmaiinbmxfwzefbwx/sql/new
-- 2. After testing on the dev link, run in: **Mumbai (prod)** — project nptxjfvkqjuekgkspemu
--    https://supabase.com/dashboard/project/nptxjfvkqjuekgkspemu/sql/new
-- Check the project ref in the address bar before running.
--
-- ORDER: in each project, run this only AFTER the app code that goes with it is live there (dev branch for dev, main for
-- Mumbai). The older app reads exams straight from the tables, so senseis would see no exams until the new code is out.
-- The new code works before and after this file.
--
-- 27 Dec 2026 — Belt grading (ROADMAP #145): exam fees hidden from senseis + minimum classes per belt.
--   1. belt_ranks.min_classes_from_previous: classes needed on the belt before. Empty = no minimum. Each dojo has its
--      own belt list, so each dojo has its own numbers (Super Admin → Companies → Edit → Belt grading).
--   2. Senseis (role coach) no longer read grading_exams / grading_exam_candidates directly. They read the same rows
--      without fee_amount, belt_fees and fee_paid through gym_grading_exams() and gym_grading_candidates().
--      Owners, managers, students and super admin: unchanged.
-- Nothing is deleted or dropped (CLAUDE.md Rule #1). Safe to run twice.
-- Status: run on dev 27 Dec 2026 (by Anand; Step 2 checks as expected). Mumbai 28 Dec 2026 (by Anand, after the deploy; checks as expected).

begin;

-- 1. Minimum classes per belt
alter table public.belt_ranks add column if not exists min_classes_from_previous integer;
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'belt_ranks_min_classes_check') then
    alter table public.belt_ranks add constraint belt_ranks_min_classes_check
      check (min_classes_from_previous is null or min_classes_from_previous between 0 and 1000);
  end if;
end $$;

-- 2. Exams and their lists without any fee, for the gym's coaches / senseis only (everyone else gets no rows here:
--    they read the tables). get_my_role() is null for an archived login or an inactive company.
create or replace function public.gym_grading_exams()
returns table (id uuid, company_id uuid, exam_date date, exam_time time, venue text, notes text, status text, created_at timestamptz)
language sql stable security definer set search_path = public as $$
  select e.id, e.company_id, e.exam_date, e.exam_time, e.venue, e.notes, e.status, e.created_at
  from public.grading_exams e
  where (select public.get_my_role()) = 'coach' and e.company_id = (select public.get_my_company_id());
$$;

create or replace function public.gym_grading_candidates()
returns table (id uuid, exam_id uuid, student_id uuid, from_rank_id uuid, to_rank_id uuid, result text,
  notice_sent_at timestamptz, result_sent_at timestamptz, removed_at timestamptz, cancel_sent_at timestamptz,
  created_at timestamptz, exam_date date, exam_status text)
language sql stable security definer set search_path = public as $$
  select c.id, c.exam_id, c.student_id, c.from_rank_id, c.to_rank_id, c.result,
    c.notice_sent_at, c.result_sent_at, c.removed_at, c.cancel_sent_at, c.created_at, e.exam_date, e.status
  from public.grading_exam_candidates c join public.grading_exams e on e.id = c.exam_id
  where (select public.get_my_role()) = 'coach' and c.company_id = (select public.get_my_company_id());
$$;

revoke all on function public.gym_grading_exams() from public, anon;
revoke all on function public.gym_grading_candidates() from public, anon;
grant execute on function public.gym_grading_exams() to authenticated;
grant execute on function public.gym_grading_candidates() to authenticated;

-- 3. The two read rules, without coaches
alter policy "iso grading_exams select" on public.grading_exams
  using ((select public.get_my_role()) = 'super_admin'
    or ((select public.get_my_role()) in ('company_admin', 'partner', 'client') and company_id = (select public.get_my_company_id())));

alter policy "iso grading_exam_candidates select" on public.grading_exam_candidates
  using ((select public.get_my_role()) = 'super_admin'
    or student_id = (select auth.uid())
    or ((select public.get_my_role()) in ('company_admin', 'partner') and company_id = (select public.get_my_company_id())));

commit;

notify pgrst, 'reload schema';

-- ---------------------------------------------------------------------------------------------
-- Step 2 — checks (read-only)
-- ---------------------------------------------------------------------------------------------
-- a) Expect 2 rows, neither mentioning coach
-- select policyname, qual from pg_policies where schemaname = 'public'
--   and policyname in ('iso grading_exams select', 'iso grading_exam_candidates select');
-- b) Expect 1 row
-- select column_name from information_schema.columns
--   where table_schema = 'public' and table_name = 'belt_ranks' and column_name = 'min_classes_from_previous';
-- c) Expect 2 rows, both with anon = false, signed_in = true
-- select proname, has_function_privilege('anon', oid, 'execute') as anon, has_function_privilege('authenticated', oid, 'execute') as signed_in
--   from pg_proc where pronamespace = 'public'::regnamespace and proname in ('gym_grading_exams', 'gym_grading_candidates');
