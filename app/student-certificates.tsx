'use client'

// Certificates section on the student page (11 Dec 2026; rules in lib/certificates.ts). Dojos with belt grading on.
// Reads its own data once per student: this student's certificates, their passed grading results, and (owner /
// partner only, for the duplicate check) the gym's certificate numbers. Owner / partner add and edit; senseis read.
// No delete (Rule #1): a wrong or reissued number is fixed by editing the row.
// Probes student_certificates: an error = the table isn't there yet = the section is hidden.

import { useCallback, useEffect, useMemo, useState } from 'react'
import { supabase } from '@/lib/supabase'
import { senseiCandidates } from '@/lib/grading-load'
import { type Country, formatDate, localDateIso } from '@/lib/locale'
import { type BeltRank, beltLabel, beltOptions } from '@/lib/belts'
import {
  type StudentCertificate, type PassedResult, CERTIFICATE_COLUMNS, PASSED_RESULT_SELECT, passedResults,
  normalizeCertNo, certNoProblem, issuedOnProblem, beltPairProblem, duplicateOf, sortCertificates, pendingResults,
  certificateLine, pendingLine, duplicateText, beltPairText, currentBeltCertText, isDuplicateError, isResultTakenError,
  CERT_NO_MAX,
} from '@/lib/certificates'

type Draft = {
  id: string | null              // null = new
  resultId: string | null        // linked grading result (kept on edit)
  examDate: string | null        // the linked result's exam date ("From the 1 Dec grading")
  number: string
  issuedOn: string
  from: string
  to: string
  changeBelts: boolean           // linked: the read-only belts were opened with Change
}

type DupInfo = { text: string } | null

const input = 'w-full bg-gray-800 text-white rounded-lg px-4 py-2.5 outline-none focus:ring-2 focus:ring-orange-500 border border-gray-700 text-sm'

export default function StudentCertificates(p: {
  companyId: string
  student: { id: string; full_name: string; current_rank_id?: string | null }
  ranks: BeltRank[]
  country: Country | null
  canEdit: boolean               // owner / partner
  onBeltText?: (text: string | null) => void   // "Cert #2801" / "Cert no. not entered" for the belt line
}) {
  const { companyId, student, ranks, country, canEdit, onBeltText } = p
  const [certs, setCerts] = useState<StudentCertificate[] | null>(null)   // null = not loaded / table missing
  const [results, setResults] = useState<PassedResult[]>([])
  const [gymCerts, setGymCerts] = useState<Pick<StudentCertificate, 'id' | 'certificate_no' | 'student_id' | 'from_belt' | 'to_belt' | 'issued_on'>[]>([])
  const [names, setNames] = useState<Record<string, string>>({})
  const [draft, setDraft] = useState<Draft | null>(null)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [dbDup, setDbDup] = useState<DupInfo>(null)

  const [reloadKey, setReloadKey] = useState(0)
  useEffect(() => {
    let off = false
    ;(async () => {
    const [mine, passed] = await Promise.all([
      supabase.from('student_certificates').select(CERTIFICATE_COLUMNS).eq('student_id', student.id),
      // Senseis read exams without the fees, through the database function (lib/grading-load.ts)
      canEdit
        ? supabase.from('grading_exam_candidates').select(PASSED_RESULT_SELECT)
          .eq('student_id', student.id).eq('result', 'pass').is('removed_at', null)
        : senseiCandidates(supabase, companyId, { studentId: student.id }).then(r => ({
          error: r.error, data: (r.data || []).map(c => ({ ...c, grading_exams: { exam_date: c.exam_date || '', status: c.exam_status || '' } })),
        })),
    ])
    if (off) return
    if (mine.error) { setCerts(null); return }
    setCerts(sortCertificates((mine.data || []) as StudentCertificate[]))
    if (passed.error) console.error('Passed results error:', passed.error)
    setResults(passed.error ? [] : passedResults((passed.data || []) as unknown as Parameters<typeof passedResults>[0]))
    if (canEdit) {
      // Duplicate check on screen: every number in the gym (small table; owner / partner only)
      const all = await supabase.from('student_certificates').select('id, certificate_no, student_id, from_belt, to_belt, issued_on').eq('company_id', companyId)
      if (!off && !all.error) setGymCerts(all.data || [])
    }
    })()
    return () => { off = true }
  }, [student.id, companyId, canEdit, reloadKey])

  // Names of students holding a number typed again (asked only when needed)
  const lookupName = useCallback(async (studentId: string) => {
    if (studentId === student.id) return student.full_name
    if (names[studentId] !== undefined) return names[studentId]
    const { data } = await supabase.from('profiles').select('full_name').eq('id', studentId).maybeSingle()
    const n = (data?.full_name as string | undefined) || ''
    setNames(prev => ({ ...prev, [studentId]: n }))
    return n
  }, [names, student.id, student.full_name])

  const pending = useMemo(() => certs ? pendingResults(results, certs) : [], [results, certs])
  const beltText = certs ? currentBeltCertText(student.current_rank_id, certs, pending) : null
  useEffect(() => { onBeltText?.(beltText) }, [beltText, onBeltText])

  // Duplicate as the number is typed
  const dup = draft ? duplicateOf(draft.number, gymCerts, draft.id) : null
  const dupMessage = dup ? duplicateText(dup, dup.student_id === student.id ? student.full_name : (names[dup.student_id] ?? ''), ranks, country) : null

  if (certs === null) return null

  const today = localDateIso()
  const openNew = (r: PassedResult | null) => {
    setError(''); setDbDup(null)
    setDraft({
      id: null, resultId: r?.id ?? null, examDate: r?.exam_date ?? null, number: '', issuedOn: today,
      from: r?.from_rank_id ?? '', to: r?.to_rank_id ?? '', changeBelts: !r || !r.from_rank_id,
    })
  }
  const openEdit = (c: StudentCertificate) => {
    if (!canEdit) return
    setError(''); setDbDup(null)
    const r = results.find(x => x.id === c.grading_result_id)
    setDraft({
      id: c.id, resultId: c.grading_result_id, examDate: r?.exam_date ?? null, number: c.certificate_no, issuedOn: c.issued_on,
      from: c.from_belt, to: c.to_belt, changeBelts: !c.grading_result_id,
    })
  }
  // The next passed result without a certificate (Add certificate pre-fills from it)
  const nextPending = pending[0] ?? null

  const problem = draft
    ? certNoProblem(draft.number) || issuedOnProblem(draft.issuedOn, today) || beltPairProblem(draft.from, draft.to, ranks)
    : null

  const save = async () => {
    if (!draft || saving) return
    if (problem) { setError(problem); return }
    if (dup) return
    setSaving(true); setError(''); setDbDup(null)
    const fields = { certificate_no: normalizeCertNo(draft.number), issued_on: draft.issuedOn, from_belt: draft.from, to_belt: draft.to }
    const res = draft.id
      ? await supabase.from('student_certificates').update(fields).eq('id', draft.id).select('id')
      : await supabase.from('student_certificates').insert({
          ...fields, company_id: companyId, student_id: student.id, grading_result_id: draft.resultId,
        }).select('id')
    setSaving(false)
    if (res.error) {
      if (isResultTakenError(res.error)) { setError('This grading already has a certificate. Close and open the page again.'); return }
      if (isDuplicateError(res.error)) {
        // Someone saved the same number a moment ago: show who has it, keep the sheet open
        const { data } = await supabase.from('student_certificates').select('id, certificate_no, student_id, from_belt, to_belt, issued_on')
          .eq('company_id', companyId).eq('certificate_no', fields.certificate_no).maybeSingle()
        if (data) {
          setGymCerts(prev => prev.some(x => x.id === data.id) ? prev : [...prev, data])
          const n = await lookupName(data.student_id)
          setDbDup({ text: duplicateText(data, n, ranks, country) })
        } else setDbDup({ text: `${fields.certificate_no} is already given to another student` })
        return
      }
      console.error('Certificate save error:', res.error)
      setError(/future/i.test(res.error.message) ? "The date issued can't be in the future" : /row-level security/i.test(res.error.message) ? 'Not allowed for your login' : "Couldn't save. Try again.")
      return
    }
    if (!res.data?.length) { setError('Not allowed for your login'); return }
    setDraft(null)
    setReloadKey(k => k + 1)
  }

  const linked = !!draft?.resultId && !draft.changeBelts
  const options = beltOptions(ranks)

  return (
    <div className="mt-4" data-testid="certificates">
      <div className="flex items-center justify-between mb-1.5">
        <p className="text-xs text-gray-500 uppercase tracking-wider">Certificates</p>
        {canEdit && (
          <button type="button" data-testid="cert-add" onClick={() => openNew(nextPending)}
            className="text-xs text-orange-400 hover:text-orange-300 py-1.5">+ Add certificate</button>
        )}
      </div>

      {/* Passed gradings with no certificate yet */}
      {pending.map(r => (
        <div key={r.id} data-testid="cert-pending" className="flex items-center justify-between gap-2 text-sm text-amber-300 bg-amber-950/40 border border-amber-900 rounded-lg px-3 py-2 mb-1.5">
          <span>{pendingLine(r, ranks, country)}</span>
          {canEdit && (
            <button type="button" onClick={() => openNew(r)} data-testid="cert-pending-add"
              className="shrink-0 text-xs font-semibold text-white bg-orange-500 hover:bg-orange-400 rounded-md px-2.5 py-1.5">Add</button>
          )}
        </div>
      ))}

      {certs.length === 0 ? (
        <p className="text-sm text-gray-500" data-testid="cert-empty">No certificates yet</p>
      ) : (
        <ul className="space-y-1">
          {certs.map(c => (
            <li key={c.id}>
              {canEdit ? (
                <button type="button" data-testid="cert-row" onClick={() => openEdit(c)}
                  className="w-full text-left text-sm text-gray-200 hover:bg-gray-800/60 rounded-lg px-2 py-1.5 -mx-2">
                  {certificateLine(c, ranks, country)}
                </button>
              ) : (
                <p data-testid="cert-row" className="text-sm text-gray-200 py-1">{certificateLine(c, ranks, country)}</p>
              )}
            </li>
          ))}
        </ul>
      )}

      {/* Add / edit sheet */}
      {draft && (
        <div className="fixed inset-0 z-50 bg-black/70 flex items-end sm:items-center justify-center p-4" role="dialog" aria-modal="true" aria-label={draft.id ? 'Edit certificate' : 'Add certificate'}>
          <div className="w-full max-w-sm bg-gray-900 border border-gray-800 rounded-2xl p-5 space-y-3 max-h-[90vh] overflow-y-auto">
            <h3 className="font-semibold text-white">{draft.id ? 'Edit certificate' : 'Add certificate'}</h3>
            <div>
              <label className="text-xs text-gray-500 mb-1 block" htmlFor="cert-no">Certificate no.</label>
              <input id="cert-no" data-testid="cert-no" type="text" inputMode="text" autoComplete="off" maxLength={CERT_NO_MAX + 10}
                value={draft.number} onChange={e => {
                  setDraft({ ...draft, number: e.target.value }); setDbDup(null); setError('')
                  const d = duplicateOf(e.target.value, gymCerts, draft.id)
                  if (d) lookupName(d.student_id)   // whose number it is, for the red message
                }}
                className={input} />
              {(dupMessage || dbDup) && (
                <p data-testid="cert-duplicate" className="text-xs text-red-400 mt-1">{dupMessage || dbDup?.text}</p>
              )}
            </div>
            <div>
              <label className="text-xs text-gray-500 mb-1 block" htmlFor="cert-issued">Date issued</label>
              <input id="cert-issued" data-testid="cert-issued" type="date" max={today}
                value={draft.issuedOn} onChange={e => { setDraft({ ...draft, issuedOn: e.target.value }); setError('') }}
                className={input} />
            </div>
            {linked ? (
              <div>
                <p className="text-xs text-gray-500 mb-1">Belts</p>
                <p className="text-sm text-white" data-testid="cert-belts">
                  {beltPairText(ranks, draft.from, draft.to)}
                  <button type="button" data-testid="cert-change-belts" onClick={() => setDraft({ ...draft, changeBelts: true })}
                    className="ml-2 text-xs text-orange-400 hover:text-orange-300">Change</button>
                </p>
                {draft.examDate && <p className="text-xs text-gray-500 mt-0.5">From the {formatDate(draft.examDate, country, 'dayMonth')} grading</p>}
              </div>
            ) : (
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="text-xs text-gray-500 mb-1 block" htmlFor="cert-from">From belt</label>
                  <select id="cert-from" data-testid="cert-from" value={draft.from} onChange={e => { setDraft({ ...draft, from: e.target.value }); setError('') }} className={input}>
                    <option value="">Pick…</option>
                    {beltOptions(ranks, draft.from).map(r => <option key={r.id} value={r.id}>{beltLabel(r)}</option>)}
                  </select>
                </div>
                <div>
                  <label className="text-xs text-gray-500 mb-1 block" htmlFor="cert-to">To belt</label>
                  <select id="cert-to" data-testid="cert-to" value={draft.to} onChange={e => { setDraft({ ...draft, to: e.target.value }); setError('') }} className={input}>
                    <option value="">Pick…</option>
                    {beltOptions(ranks, draft.to)
                      .filter(r => { const f = options.find(x => x.id === draft.from); return !f || r.rank_order > f.rank_order || r.id === draft.to })
                      .map(r => <option key={r.id} value={r.id}>{beltLabel(r)}</option>)}
                  </select>
                </div>
                {draft.resultId && draft.examDate && <p className="col-span-2 text-xs text-gray-500">From the {formatDate(draft.examDate, country, 'dayMonth')} grading</p>}
              </div>
            )}
            {(error || (draft.number.trim() && problem)) && <p data-testid="cert-error" className="text-xs text-red-400">{error || problem}</p>}
            <div className="flex gap-2 pt-1">
              <button type="button" data-testid="cert-save" onClick={save} disabled={saving || !!dup || !!dbDup || !!problem}
                className="flex-1 bg-orange-500 hover:bg-orange-400 text-white font-semibold py-2.5 rounded-lg text-sm transition disabled:opacity-50">
                {saving ? 'Saving…' : 'Save'}
              </button>
              <button type="button" onClick={() => setDraft(null)}
                className="px-4 py-2.5 border border-gray-700 rounded-lg text-gray-400 hover:bg-gray-800 text-sm transition">Cancel</button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
