'use client'

// The form a parent fills in (ROADMAP #146). Rules: lib/join-form.ts (the server checks them again).
// "+ Add another child" keeps the parent's details; the whole family is sent and saved together.

import { useRef, useState, type ReactNode } from 'react'
import { localDateIso } from '@/lib/locale'
import { GUARDIAN_RELATIONS } from '@/lib/guardian'
import { batchWhen } from '@/lib/batches'
import { phoneCountry, phoneHint } from '@/lib/phone'
import CountryCodePicker from '@/app/country-code-picker'
import type { JoinPage } from '@/lib/join-server'
import { type JoinDraft, type StudentDraft, EMPTY_STUDENT, MAX_CHILDREN, MEDICAL_MAX, NAME_MAX, joinRows, namesText } from '@/lib/join-form'

const BOX = 'w-full min-h-[46px] bg-white text-gray-900 rounded-lg px-3 py-2.5 border border-gray-300 outline-none focus:ring-2 focus:ring-orange-500 text-base placeholder-gray-400'

function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <label className="block">
      <span className="block text-sm font-medium text-gray-800 mb-1">{label}{hint && <span className="font-normal text-gray-500"> {hint}</span>}</span>
      {children}
    </label>
  )
}

function Choice<T extends string | boolean>({ label, value, options, onPick }: {
  label: string; value: T | null; options: { value: T; label: string }[]; onPick: (v: T) => void
}) {
  return (
    <div role="group" aria-label={label}>
      <p className="text-sm font-medium text-gray-800 mb-1">{label}</p>
      <div className="flex gap-2">
        {options.map(o => (
          <button key={String(o.value)} type="button" aria-pressed={value === o.value} onClick={() => onPick(o.value)}
            className={`flex-1 min-h-[46px] rounded-lg border text-sm font-medium px-2 ${value === o.value ? 'bg-gray-900 border-gray-900 text-white' : 'bg-white border-gray-300 text-gray-700'}`}>
            {o.label}
          </button>
        ))}
      </div>
    </div>
  )
}

export default function JoinForm({ code, dojo, branches, batches, belts }: { code: string } & Pick<JoinPage, 'dojo' | 'branches' | 'batches' | 'belts'>) {
  const [draft, setDraft] = useState<JoinDraft>({
    for_self: false, guardian_name: '', guardian_relation: '', phone_country: phoneCountry(dojo.country), phone: '',
    consent: false, students: [EMPTY_STUDENT],
  })
  const [website, setWebsite] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [sent, setSent] = useState<string[] | null>(null)
  // One id per form, kept over retries: the server saves the same form only once
  const formId = useRef('')
  const today = localDateIso()
  const self = draft.for_self
  const manyBranches = branches.length > 1

  const set = (patch: Partial<JoinDraft>) => { setError(''); setDraft(d => ({ ...d, ...patch })) }
  const setStudent = (i: number, patch: Partial<StudentDraft>) => {
    setError('')
    setDraft(d => ({ ...d, students: d.students.map((s, j) => (j === i ? { ...s, ...patch } : s)) }))
  }

  const send = async () => {
    if (busy) return
    // An adult sends one student: other children typed before switching stay on screen only for "My child"
    const form = self ? { ...draft, students: draft.students.slice(0, 1) } : draft
    const checked = joinRows(form, { branches, batches, belts }, today)
    if ('error' in checked) { setError(checked.error); return }
    setBusy(true)
    setError('')
    formId.current ||= crypto.randomUUID()
    try {
      const res = await fetch('/api/join', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...form, code, form_id: formId.current, website }),
      })
      const data = await res.json().catch(() => ({}))
      if (res.ok) { setSent(checked.rows.map(r => r.full_name)); window.scrollTo(0, 0) }
      else setError(data.error || "Couldn't send the form. Please try again.")
    } catch {
      setError("Couldn't send the form. Check your internet and try again.")
    }
    setBusy(false)
  }

  const header = (
    <header className="text-center pb-5">
      {dojo.logo_url && (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={dojo.logo_url} alt="" className={`h-16 max-w-[200px] object-contain mx-auto mb-3 ${dojo.logo_dark ? 'bg-gray-900 rounded-lg p-2' : ''}`} />
      )}
      <p className="text-xl font-bold break-words">{dojo.name}</p>
    </header>
  )

  if (sent) {
    return (
      <main data-testid="page-join-sent" className="min-h-screen bg-gray-50 text-gray-900 px-4 py-8">
        <div className="mx-auto max-w-lg bg-white border border-gray-200 rounded-2xl p-6 text-center">
          {header}
          <h1 className="text-lg font-semibold">Thank you ✓</h1>
          <p role="status" className="mt-2 text-gray-700">
            The dojo has {self ? 'your details' : `the details of ${namesText(sent)}`} and will confirm with you.
          </p>
          <p className="mt-4 text-sm text-gray-500">You can close this page.</p>
        </div>
      </main>
    )
  }

  return (
    <main data-testid="page-join" className="min-h-screen bg-gray-50 text-gray-900 px-4 py-6">
      <form noValidate className="mx-auto max-w-lg space-y-4" onSubmit={e => { e.preventDefault(); send() }}>
        {header}
        <div>
          <h1 className="text-lg font-semibold">Student details form</h1>
          <p className="text-sm text-gray-600">Takes about 2 minutes. The dojo checks it and confirms with you.</p>
        </div>

        <section className="bg-white border border-gray-200 rounded-2xl p-4">
          <Choice label="Who is joining?" value={self} onPick={v => set({ for_self: v })}
            options={[{ value: false, label: 'My child' }, { value: true, label: 'Myself' }]} />
        </section>

        {(self ? draft.students.slice(0, 1) : draft.students).map((s, i) => (
          <section key={i} data-testid="join-student" className="bg-white border border-gray-200 rounded-2xl p-4 space-y-4">
            <div className="flex items-center justify-between gap-3">
              <h2 className="font-semibold">{self ? 'Your details' : draft.students.length > 1 ? `Child ${i + 1}` : "Child's details"}</h2>
              {!self && i > 0 && (
                <button type="button" onClick={() => set({ students: draft.students.filter((_, j) => j !== i) })}
                  className="text-sm text-gray-500 underline px-2 py-1.5">Remove</button>
              )}
            </div>
            <Field label="Full name">
              <input className={BOX} value={s.full_name} maxLength={NAME_MAX} autoComplete={self ? 'name' : 'off'}
                onChange={e => setStudent(i, { full_name: e.target.value })} />
            </Field>
            <div className="grid grid-cols-2 gap-3">
              <Field label="Date of birth">
                <input type="date" className={BOX} value={s.date_of_birth} max={today}
                  onChange={e => setStudent(i, { date_of_birth: e.target.value })} />
              </Field>
              <Field label="Gender" hint="(optional)">
                <select className={BOX} value={s.gender} onChange={e => setStudent(i, { gender: e.target.value })}>
                  <option value="">Select</option>
                  {['Male', 'Female', 'Other'].map(g => <option key={g}>{g}</option>)}
                </select>
              </Field>
            </div>
            <div>
              <Field label="Medical conditions or injuries">
                <textarea className={`${BOX} disabled:bg-gray-100`} rows={2} maxLength={MEDICAL_MAX} disabled={s.medical_none}
                  placeholder={s.medical_none ? 'None' : 'e.g. asthma, old knee injury'}
                  value={s.medical_none ? '' : s.medical} onChange={e => setStudent(i, { medical: e.target.value })} />
              </Field>
              <label className="mt-1 flex items-center gap-2 min-h-[40px] text-sm text-gray-700">
                <input type="checkbox" className="w-5 h-5 accent-orange-500" checked={s.medical_none}
                  onChange={e => setStudent(i, { medical_none: e.target.checked })} />
                None
              </label>
            </div>

            {manyBranches && (
              <Field label="Branch" hint="(optional)">
                <select className={BOX} value={s.branch_id} onChange={e => setStudent(i, { branch_id: e.target.value, batch_id: '' })}>
                  <option value="">Not sure</option>
                  {branches.map(b => <option key={b.id} value={b.id}>{b.name}</option>)}
                </select>
              </Field>
            )}
            {batches.length > 0 && (
              <Field label="Batch" hint="(optional)">
                <select className={BOX} value={s.batch_id} onChange={e => setStudent(i, {
                  batch_id: e.target.value,
                  ...(e.target.value && manyBranches ? { branch_id: batches.find(b => b.id === e.target.value)!.branch_id } : {}),
                })}>
                  <option value="">Not sure</option>
                  {batches.filter(b => !s.branch_id || b.branch_id === s.branch_id).map(b => (
                    <option key={b.id} value={b.id}>
                      {manyBranches && !s.branch_id ? `${branches.find(x => x.id === b.branch_id)?.name} · ` : ''}{b.name}{batchWhen(b, dojo.country) ? ` (${batchWhen(b, dojo.country)})` : ''}
                    </option>
                  ))}
                </select>
              </Field>
            )}

            <Choice label={self ? 'Do you already train at this dojo?' : 'Does your child already train at this dojo?'} value={s.already_training}
              onPick={v => setStudent(i, { already_training: v })}
              options={[{ value: false, label: 'No, new' }, { value: true, label: 'Yes' }]} />
            {s.already_training && (
              <div className="space-y-4">
                {belts.length > 0 && (
                  <Field label="Current belt" hint="(optional)">
                    <select className={BOX} value={s.rank_id} onChange={e => setStudent(i, { rank_id: e.target.value })}>
                      <option value="">Not sure</option>
                      {belts.map(b => <option key={b.id} value={b.id}>{b.label}</option>)}
                    </select>
                  </Field>
                )}
                <div className="grid grid-cols-2 gap-3">
                  {s.rank_id && (
                    <Field label="Belt since" hint="(optional)">
                      <input type="date" className={BOX} value={s.belt_since} max={today} onChange={e => setStudent(i, { belt_since: e.target.value })} />
                    </Field>
                  )}
                  <Field label="Joined on" hint="(optional)">
                    <input type="date" className={BOX} value={s.joined_on} max={today} onChange={e => setStudent(i, { joined_on: e.target.value })} />
                  </Field>
                </div>
              </div>
            )}
          </section>
        ))}

        {!self && draft.students.length < MAX_CHILDREN && (
          // A brother or sister usually goes to the same branch
          <button type="button" onClick={() => set({ students: [...draft.students, { ...EMPTY_STUDENT, branch_id: draft.students[0].branch_id }] })}
            className="w-full min-h-[46px] rounded-xl border border-dashed border-gray-400 text-gray-700 text-sm font-medium">
            + Add another child
          </button>
        )}

        <section className="bg-white border border-gray-200 rounded-2xl p-4 space-y-4">
          <h2 className="font-semibold">{self ? 'Your phone' : 'Parent or guardian'}</h2>
          {!self && (
            <>
              <Field label="Your name">
                <input className={BOX} value={draft.guardian_name} maxLength={NAME_MAX} autoComplete="name"
                  onChange={e => set({ guardian_name: e.target.value })} />
              </Field>
              <Choice label="You are the child's" value={draft.guardian_relation || null} onPick={v => set({ guardian_relation: v })}
                options={GUARDIAN_RELATIONS.map(r => ({ value: r as string, label: r }))} />
            </>
          )}
          <div>
            <p className="text-sm font-medium text-gray-800 mb-1">WhatsApp number</p>
            <div className="flex gap-2">
              <CountryCodePicker value={phoneCountry(draft.phone_country)} onChange={c => set({ phone_country: c })} />
              <input type="tel" className={BOX} aria-label="WhatsApp number" autoComplete="tel-national"
                placeholder={phoneHint(phoneCountry(draft.phone_country))} value={draft.phone} onChange={e => set({ phone: e.target.value })} />
            </div>
          </div>
          {/* Honeypot: hidden from people, bots fill it */}
          <div className="hidden" aria-hidden="true">
            <input name="website" tabIndex={-1} autoComplete="off" value={website} onChange={e => setWebsite(e.target.value)} />
          </div>
          <label className="flex items-start gap-3 text-sm text-gray-700">
            <input type="checkbox" className="mt-0.5 w-5 h-5 shrink-0 accent-orange-500" checked={draft.consent}
              onChange={e => set({ consent: e.target.checked })} />
            <span>{self ? 'I agree that' : 'I am the parent or guardian, and I agree that'} {dojo.name} keeps these details to run its classes.</span>
          </label>
        </section>

        {error && <p role="alert" className="text-sm text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2.5">{error}</p>}
        <button type="submit" disabled={busy}
          className="w-full min-h-[50px] rounded-xl bg-orange-600 hover:bg-orange-700 text-white font-semibold disabled:opacity-60">
          {busy ? 'Sending…' : 'Send to the dojo'}
        </button>
        <p className="text-center text-xs text-gray-500 pb-4">Form by CoachBoard</p>
      </form>
    </main>
  )
}
