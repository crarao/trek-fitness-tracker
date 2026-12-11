// Belt certificates on the student (11 Dec 2026; supabase/migrations/20261211120000_student_certificates.sql).
// One row per printed certificate: number, date issued, from belt → to belt; optional link to the PASS grading result
// it is for (grading_exam_candidates.id; one certificate per result). The number is text, saved trimmed + uppercase,
// unique per company (DB unique index on upper(btrim)). Never auto-assigned. No delete: edit to fix.
// Owner / partner add and edit; senseis read. Dojos with belt grading on only.
// UI: app/student-certificates.tsx (student page), app/company/page.tsx (search), app/company/dojo-home.tsx (nudge).
// Check: scripts/check-certificates.ts

import { type Country, formatDate } from './locale'
import { type BeltRank } from './belts'

export type StudentCertificate = {
  id: string
  company_id: string
  student_id: string
  grading_result_id: string | null
  certificate_no: string
  issued_on: string
  from_belt: string
  to_belt: string
  entered_by: string | null
  entered_at: string
  updated_by: string | null
  updated_at: string | null
}
export const CERTIFICATE_COLUMNS = 'id, company_id, student_id, grading_result_id, certificate_no, issued_on, from_belt, to_belt, entered_by, entered_at, updated_by, updated_at'

// A passed grading result (grading_exam_candidates row + its exam), as read for certificates
export type PassedResult = {
  id: string                 // grading_exam_candidates.id
  student_id: string
  from_rank_id: string | null
  to_rank_id: string
  exam_id: string
  exam_date: string
}

// Candidates read with grading_exams!inner(exam_date, status); passed results of COMPLETED exams only
export const PASSED_RESULT_SELECT = 'id, student_id, from_rank_id, to_rank_id, exam_id, result, removed_at, grading_exams!inner(exam_date, status)'
type RawCandidate = {
  id: string; student_id: string; from_rank_id: string | null; to_rank_id: string; exam_id: string
  result: string | null; removed_at?: string | null
  grading_exams: { exam_date: string; status: string } | { exam_date: string; status: string }[] | null
}
export function passedResults(rows: RawCandidate[]): PassedResult[] {
  return rows.flatMap(r => {
    const exam = Array.isArray(r.grading_exams) ? r.grading_exams[0] : r.grading_exams
    if (r.result !== 'pass' || r.removed_at || !exam || exam.status !== 'completed') return []
    return [{ id: r.id, student_id: r.student_id, from_rank_id: r.from_rank_id, to_rank_id: r.to_rank_id, exam_id: r.exam_id, exam_date: exam.exam_date }]
  })
}

export const CERT_NO_MAX = 40

// Saved form of a number: spaces trimmed, uppercase (" dsska/26/1 " → "DSSKA/26/1")
export function normalizeCertNo(value: string | null | undefined): string {
  return (value || '').trim().toUpperCase()
}

export function certNoProblem(value: string | null | undefined): string | null {
  const n = normalizeCertNo(value)
  if (!n) return 'Enter the certificate number'
  if (n.length > CERT_NO_MAX) return `Certificate number: at most ${CERT_NO_MAX} characters`
  return null
}

export function issuedOnProblem(value: string | null | undefined, today: string): string | null {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return 'Enter the date issued'
  if (value > today) return "The date issued can't be in the future"
  return null
}

// To must be higher up the ladder than From
export function beltPairProblem(fromId: string, toId: string, ranks: Pick<BeltRank, 'id' | 'rank_order'>[]): string | null {
  if (!fromId || !toId) return 'Pick both belts'
  const from = ranks.find(r => r.id === fromId)
  const to = ranks.find(r => r.id === toId)
  if (!from || !to) return 'Pick both belts'
  if (to.rank_order <= from.rank_order) return 'The To belt must be higher than the From belt'
  return null
}

// Another certificate in the gym with the same number (excludeId = the one being edited)
export function duplicateOf<T extends Pick<StudentCertificate, 'id' | 'certificate_no'>>(value: string, certs: T[], excludeId?: string | null): T | null {
  const n = normalizeCertNo(value)
  if (!n) return null
  return certs.find(c => c.id !== excludeId && normalizeCertNo(c.certificate_no) === n) ?? null
}

// Newest first: date issued, then entered
export function sortCertificates<T extends Pick<StudentCertificate, 'issued_on' | 'entered_at'>>(certs: T[]): T[] {
  return [...certs].sort((a, b) => b.issued_on.localeCompare(a.issued_on) || (b.entered_at || '').localeCompare(a.entered_at || ''))
}

// Passed results with no certificate linked yet, newest exam first
export function pendingResults(results: PassedResult[], certs: Pick<StudentCertificate, 'grading_result_id'>[]): PassedResult[] {
  const linked = new Set(certs.map(c => c.grading_result_id).filter(Boolean))
  return results.filter(r => !linked.has(r.id)).sort((a, b) => b.exam_date.localeCompare(a.exam_date))
}

const beltName = (ranks: Pick<BeltRank, 'id' | 'belt_name'>[], id: string | null | undefined) =>
  ranks.find(r => r.id === id)?.belt_name || 'Belt'

// "Yellow → Orange"
export function beltPairText(ranks: Pick<BeltRank, 'id' | 'belt_name'>[], fromId: string | null | undefined, toId: string | null | undefined): string {
  return `${beltName(ranks, fromId)} → ${beltName(ranks, toId)}`
}

// List row: "#2801 · Yellow → Orange · issued 12 Dec 2026"
export function certificateLine(c: Pick<StudentCertificate, 'certificate_no' | 'from_belt' | 'to_belt' | 'issued_on'>, ranks: Pick<BeltRank, 'id' | 'belt_name'>[], country: Country | null): string {
  return `#${c.certificate_no} · ${beltPairText(ranks, c.from_belt, c.to_belt)} · issued ${formatDate(c.issued_on, country, 'medium')}`
}

// Search match line: "Cert #2801 · Yellow → Orange · 12 Dec 2026"
export function certificateSearchLine(c: Pick<StudentCertificate, 'certificate_no' | 'from_belt' | 'to_belt' | 'issued_on'>, ranks: Pick<BeltRank, 'id' | 'belt_name'>[], country: Country | null): string {
  return `Cert #${c.certificate_no} · ${beltPairText(ranks, c.from_belt, c.to_belt)} · ${formatDate(c.issued_on, country, 'medium')}`
}

// Pending hint: "Passed Orange on 1 Dec · certificate not entered"
export function pendingLine(r: PassedResult, ranks: Pick<BeltRank, 'id' | 'belt_name'>[], country: Country | null): string {
  return `Passed ${beltName(ranks, r.to_rank_id)} on ${formatDate(r.exam_date, country, 'dayMonth')} · certificate not entered`
}

// Duplicate message: "2817 is already given to Ravi K · Yellow → Orange · issued 3 Nov"
export function duplicateText(c: Pick<StudentCertificate, 'certificate_no' | 'from_belt' | 'to_belt' | 'issued_on'>, studentName: string, ranks: Pick<BeltRank, 'id' | 'belt_name'>[], country: Country | null): string {
  const who = studentName.trim() || 'another student'
  return `${c.certificate_no} is already given to ${who} · ${beltPairText(ranks, c.from_belt, c.to_belt)} · issued ${formatDate(c.issued_on, country, 'dayMonth')}`
}

// Belt section line suffix for the CURRENT belt: "Cert #2801", "Cert no. not entered" (the belt came from a passed
// grading with no certificate), or null (nothing to say: e.g. a belt set by hand)
export function currentBeltCertText(
  currentRankId: string | null | undefined,
  certs: Pick<StudentCertificate, 'certificate_no' | 'to_belt' | 'issued_on' | 'entered_at'>[],
  pending: Pick<PassedResult, 'to_rank_id'>[],
): string | null {
  if (!currentRankId) return null
  const cert = sortCertificates(certs.filter(c => c.to_belt === currentRankId))[0]
  if (cert) return `Cert #${cert.certificate_no}`
  if (pending.some(r => r.to_rank_id === currentRankId)) return 'Cert no. not entered'
  return null
}

// Postgres unique violation on the number (two people saving at once)
export function isDuplicateError(err: { code?: string; message?: string } | null | undefined): boolean {
  if (!err) return false
  const msg = err.message || ''
  return /student_certificates_no_unique/.test(msg) || (err.code === '23505' && !/result_unique/.test(msg))
}
export function isResultTakenError(err: { code?: string; message?: string } | null | undefined): boolean {
  return !!err && /student_certificates_result_unique/.test(err.message || '')
}

// Search: exact match on the number, trimmed + uppercase. Returns the certificates that match (any student)
export function certificateMatches<T extends Pick<StudentCertificate, 'certificate_no'>>(query: string, certs: T[]): T[] {
  const n = normalizeCertNo(query)
  if (!n) return []
  return certs.filter(c => normalizeCertNo(c.certificate_no) === n)
}
