-- 1. Run in: Dev — project nnxrmaiinbmxfwzefbwx
--    SQL Editor: https://supabase.com/dashboard/project/nnxrmaiinbmxfwzefbwx/sql/new
-- 2. After testing on the dev link, run in: Mumbai (prod) — project nptxjfvkqjuekgkspemu
--    SQL Editor: https://supabase.com/dashboard/project/nptxjfvkqjuekgkspemu/sql/new
-- Check the project ref in the address bar before running.
--
-- Certificates on the student profile (11 Dec 2026; lib/certificates.ts, app/student-certificates.tsx).
--   DSSKA's printed belt certificate (association-issued, a plain number such as 2801) arrives days or weeks after
--   the exam, so it is entered on the student, not on the exam screen. One row per certificate:
--   number, date issued, from belt → to belt, who entered it and when. Optional link to the grading result it is for
--   (grading_exam_candidates row with result 'pass'): one certificate per result.
--   certificate_no is text (prefixes like DSSKA/26/012 later), saved trimmed + uppercase (the app does it, and the
--   trigger below makes sure), unique per company (unique index on upper(btrim(...))). Never auto-assigned.
--   No delete: a wrong number is fixed by editing the row.
--
-- Additive only (CLAUDE.md Rule #1): one new table, three indexes, one trigger function + trigger, RLS rules.
-- No DROP, DELETE, TRUNCATE; nobody can delete a certificate (delete rule = false, no grant).
--
-- RLS (four rules + the restrictive active rule, like every table since 17 Nov):
--   select: owner, partners and coaches (senseis) of the gym; super admin all.
--   insert / update: owner and partners of the gym (super admin all); the student must be a client of the gym and a
--   linked result must be a PASS of that same student in that gym.
--   delete: nobody. Clients: nothing.
--
-- Step 0 (read-only, run first, separately). Expect:
--   a) 0 rows — no certificate column or table yet (the 7 Dec exam-screen build was never started)
--   select table_name, column_name from information_schema.columns
--     where table_schema = 'public' and (column_name ilike '%cert%' or table_name ilike '%cert%');
--   b) 4 rows — the grading tables are there
--   select table_name from information_schema.tables where table_schema = 'public'
--     and table_name in ('belt_ranks', 'grading_exams', 'student_grades', 'grading_exam_candidates');
--   c) 1 row — grading_exam_candidates.removed_at exists (belt grading Phase 2 SQL ran)
--   select column_name from information_schema.columns where table_schema = 'public'
--     and table_name = 'grading_exam_candidates' and column_name = 'removed_at';

begin;

create table if not exists public.student_certificates (
  id                 uuid primary key default gen_random_uuid(),
  company_id         uuid not null references public.companies(id) on delete cascade,
  student_id         uuid not null references public.profiles(id) on delete cascade,
  grading_result_id  uuid references public.grading_exam_candidates(id) on delete set null,
  certificate_no     text not null,
  issued_on          date not null,
  from_belt          uuid not null,
  to_belt            uuid not null,
  entered_by         uuid default auth.uid() references public.profiles(id) on delete set null,
  entered_at         timestamptz not null default now(),
  updated_by         uuid references public.profiles(id) on delete set null,
  updated_at         timestamptz,
  constraint student_certificates_no_not_blank check (length(btrim(certificate_no)) between 1 and 40),
  constraint student_certificates_belts_differ check (from_belt <> to_belt),
  -- Belts are the gym's own (same company-matched keys as grading_exam_candidates)
  constraint student_certificates_from_belt_fkey foreign key (company_id, from_belt)
    references public.belt_ranks (company_id, id),
  constraint student_certificates_to_belt_fkey foreign key (company_id, to_belt)
    references public.belt_ranks (company_id, id)
);

-- No duplicate numbers within a dojo, whatever the spaces or case
create unique index if not exists student_certificates_no_unique
  on public.student_certificates (company_id, upper(btrim(certificate_no)));
-- One certificate per grading result
create unique index if not exists student_certificates_result_unique
  on public.student_certificates (grading_result_id) where grading_result_id is not null;
create index if not exists student_certificates_student
  on public.student_certificates (company_id, student_id);

comment on table public.student_certificates is
  'Belt certificates on the student (lib/certificates.ts). certificate_no trimmed + uppercase, unique per company; never deleted.';

-- Trigger: number saved trimmed + uppercase; date issued not in the future (India time, a day of slack);
-- on edit the student, gym, link to the grading result and "entered by / at" stay, and updated_by / _at are set.
create or replace function public.student_certificates_checks()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  new.certificate_no := upper(btrim(new.certificate_no));
  if new.issued_on > (now() at time zone 'Asia/Kolkata')::date + 1 then
    raise exception 'The date issued can''t be in the future';
  end if;
  if tg_op = 'UPDATE' then
    new.company_id        := old.company_id;
    new.student_id        := old.student_id;
    new.grading_result_id := old.grading_result_id;
    new.entered_by        := old.entered_by;
    new.entered_at        := old.entered_at;
    new.updated_by        := auth.uid();
    new.updated_at        := now();
  else
    new.entered_at := now();
    new.updated_by := null;
    new.updated_at := null;
  end if;
  return new;
end $$;
revoke execute on function public.student_certificates_checks() from public, anon, authenticated;

do $$
begin
  if not exists (select 1 from pg_trigger where tgname = 'student_certificates_checks'
                 and tgrelid = 'public.student_certificates'::regclass) then
    create trigger student_certificates_checks
      before insert or update on public.student_certificates
      for each row execute function public.student_certificates_checks();
  end if;
end $$;

alter table public.student_certificates enable row level security;

create policy "iso student_certificates select" on public.student_certificates for select to authenticated
  using ((select public.get_my_role()) = 'super_admin'
    or ((select public.get_my_role()) in ('company_admin', 'partner', 'coach') and company_id = (select public.get_my_company_id())));

create policy "iso student_certificates insert" on public.student_certificates for insert to authenticated
  with check ((select public.get_my_role()) = 'super_admin'
    or ((select public.get_my_role()) in ('company_admin', 'partner')
        and company_id = (select public.get_my_company_id())
        and exists (select 1 from public.profiles p where p.id = student_certificates.student_id
                    and p.company_id = student_certificates.company_id and p.role = 'client')
        and (student_certificates.grading_result_id is null or exists (
              select 1 from public.grading_exam_candidates c
              where c.id = student_certificates.grading_result_id
                and c.company_id = student_certificates.company_id
                and c.student_id = student_certificates.student_id
                and c.result = 'pass' and c.removed_at is null))));

create policy "iso student_certificates update" on public.student_certificates for update to authenticated
  using ((select public.get_my_role()) = 'super_admin'
    or ((select public.get_my_role()) in ('company_admin', 'partner') and company_id = (select public.get_my_company_id())))
  with check ((select public.get_my_role()) = 'super_admin'
    or ((select public.get_my_role()) in ('company_admin', 'partner')
        and company_id = (select public.get_my_company_id())
        and exists (select 1 from public.profiles p where p.id = student_certificates.student_id
                    and p.company_id = student_certificates.company_id and p.role = 'client')));

create policy "iso student_certificates delete" on public.student_certificates for delete to authenticated using (false);

-- Restrictive active rule (archived logins get nothing), same as every other table
create policy "iso student_certificates active" on public.student_certificates as restrictive for all to authenticated
  using ((select public.is_active_login())) with check ((select public.is_active_login()));

-- Grants: read, add, update. No delete. Logged-out: nothing.
revoke all on public.student_certificates from anon, authenticated;
grant select, insert, update on public.student_certificates to authenticated;

commit;

-- ---------------------------------------------------------------------------------------------
-- Step 2 — checks (read-only)
-- ---------------------------------------------------------------------------------------------
-- select policyname, cmd, permissive from pg_policies where tablename = 'student_certificates' order by policyname;
--   -- 5 rows: active (RESTRICTIVE, ALL), delete, insert, select, update
-- select indexname from pg_indexes where tablename = 'student_certificates' order by indexname;
--   -- student_certificates_no_unique, student_certificates_pkey, student_certificates_result_unique,
--   -- student_certificates_student
--
-- Step 3 — test on dev (QA Dojo, an E2E student with a belt; rolls back). Fill in the ids.
-- begin;
-- set local role authenticated;
-- select set_config('request.jwt.claims', json_build_object('sub', '<SENSEI>', 'role', 'authenticated')::text, true);
-- insert into public.student_certificates (company_id, student_id, certificate_no, issued_on, from_belt, to_belt)
--   values ('<QA DOJO>', '<STUDENT>', '2801', current_date, '<WHITE>', '<YELLOW>');
--   -- expect: new row violates row-level security policy (senseis read only)
-- rollback;
-- begin;
-- set local role authenticated;
-- select set_config('request.jwt.claims', json_build_object('sub', '<QA DOJO OWNER>', 'role', 'authenticated')::text, true);
-- insert into public.student_certificates (company_id, student_id, certificate_no, issued_on, from_belt, to_belt)
--   values ('<QA DOJO>', '<STUDENT>', ' dsska/26/1 ', current_date, '<WHITE>', '<YELLOW>') returning certificate_no;
--   -- expect: DSSKA/26/1
-- insert into public.student_certificates (company_id, student_id, certificate_no, issued_on, from_belt, to_belt)
--   values ('<QA DOJO>', '<STUDENT>', 'DSSKA/26/1', current_date, '<WHITE>', '<YELLOW>');
--   -- expect: duplicate key value violates unique constraint "student_certificates_no_unique"
-- rollback;
--
-- Undo (only with Anand's approval): nothing to undo in place; the app probes the table and hides Certificates when
-- it's missing. The table stays (Rule #1).
--
-- Run log:
-- - Dev (nnxrmaiinbmxfwzefbwx): run by Anand on 11 Dec 2026.
-- - Mumbai (nptxjfvkqjuekgkspemu): run by Anand on 11 Dec 2026 (before the app code reached main; the app probes the table).
