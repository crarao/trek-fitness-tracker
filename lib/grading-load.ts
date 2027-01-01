// Reads of grading exams and their lists. Senseis (role coach) never see exam fees (27 Dec): they read through
// gym_grading_exams() / gym_grading_candidates(), which leave out fee_amount, belt_fees and fee_paid, and the tables
// themselves refuse them (supabase/migrations/20261227120000_grading_sensei_fees_min_classes.sql).
// Managers without the money switch (1 Jan) don't see fees either: the pages read the *_NO_FEES columns for them and never
// save a fee. Their reads are not refused by the database (they still add exams and pick students in the tables).
// Before that SQL ran the functions don't exist: the same columns are read from the tables, still without the fees.
import type { SupabaseClient } from '@supabase/supabase-js'
import type { ExamCandidate, GradingExam } from './belts'

type Res<T> = { data: T[] | null; error: { message: string } | null }
type Listed = ExamCandidate & { exam_date?: string; exam_status?: string }

export const EXAM_NO_FEES = 'id, company_id, exam_date, exam_time, venue, notes, status, created_at'
export const CANDIDATE_NO_FEES = 'id, exam_id, student_id, from_rank_id, to_rank_id, result, notice_sent_at, result_sent_at, removed_at, cancel_sent_at, created_at'

// Has that SQL run? It also added belt_ranks.min_classes_from_previous, so one belt row (every dojo with grading has
// belts) tells, without a failed request in the browser. "Yes" is remembered until the page is reloaded.
let ready = false
async function functionsReady(sb: SupabaseClient, companyId: string): Promise<boolean> {
  if (ready) return true
  const { data } = await sb.from('belt_ranks').select('*').eq('company_id', companyId).limit(1)
  ready = !!data?.[0] && 'min_classes_from_previous' in data[0]
  return ready
}

// The gym's exams (or one of them) for a sensei, without fees
export async function senseiExams(sb: SupabaseClient, companyId: string, examId?: string): Promise<Res<GradingExam>> {
  if (await functionsReady(sb, companyId)) {
    let q = sb.rpc('gym_grading_exams').select('*')
    if (examId) q = q.eq('id', examId)
    return await q as unknown as Res<GradingExam>
  }
  let t = sb.from('grading_exams').select(EXAM_NO_FEES).eq('company_id', companyId)
  if (examId) t = t.eq('id', examId)
  return await t as unknown as Res<GradingExam>
}

// The students on the gym's exams for a sensei, without "fee paid"; each row carries its exam's date and status
export async function senseiCandidates(sb: SupabaseClient, companyId: string, only: { examId?: string; studentId?: string } = {}): Promise<Res<Listed>> {
  if (await functionsReady(sb, companyId)) {
    let q = sb.rpc('gym_grading_candidates').select('*')
    if (only.examId) q = q.eq('exam_id', only.examId)
    if (only.studentId) q = q.eq('student_id', only.studentId)
    return await q as unknown as Res<Listed>
  }
  let t = sb.from('grading_exam_candidates').select(`${CANDIDATE_NO_FEES}, grading_exams!inner(exam_date, status)`).eq('company_id', companyId)
  if (only.examId) t = t.eq('exam_id', only.examId)
  if (only.studentId) t = t.eq('student_id', only.studentId)
  const { data, error } = await t
  if (error) return { data: null, error }
  return {
    data: (data as unknown as (ExamCandidate & { grading_exams: { exam_date: string; status: string } | null })[])
      .map(({ grading_exams: e, ...c }) => ({ ...c, exam_date: e?.exam_date, exam_status: e?.status })),
    error: null,
  }
}
