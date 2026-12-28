'use client'

// Parents' forms to check (#146): tap one to read it, then Add (opens Add Student filled in, /company?fromForm=<id>)
// or Decline (hidden, never deleted; Put back under Declined). Warns when the child looks like someone already in the
// list, or was sent twice; only the dojo sees that. Rules: lib/join-review.ts.

import { useCallback, useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import { supabase } from '@/lib/supabase'
import { readAllRows } from '@/lib/read-all'
import { type Country, formatDate, localDateIso } from '@/lib/locale'
import { displayPhone } from '@/lib/phone'
import { ageOf, ageText } from '@/lib/member-dates'
import { type BeltRank, BELT_RANK_COLUMNS, beltLabel, gradingOn } from '@/lib/belts'
import { type Batch, batchWhen } from '@/lib/batches'
import { loadBatches } from '@/lib/batches-load'
import { type JoinRequest, type KnownPerson, JOIN_REQUEST_COLUMNS, TO_DECIDE, matches, trainingText } from '@/lib/join-review'

type Data = {
  forms: JoinRequest[]; total: number; declined: JoinRequest[]
  people: KnownPerson[]
  branches: Record<string, string>; batches: Record<string, Batch>; belts: Record<string, string>
}
const SHOWN = 500, DECLINED_SHOWN = 50

export default function WaitingForms({ companyId, company, country, onToast }: {
  companyId: string
  company: { client_limit?: number | null; pt_limit?: number | null; grading_enabled?: boolean | null }
  country: Country
  onToast: (text: string) => void
}) {
  const router = useRouter()
  const [data, setData] = useState<Data | null>(null)
  const [failed, setFailed] = useState(false)
  const [open, setOpen] = useState<string | null>(null)
  const [asking, setAsking] = useState<string | null>(null)
  const [showDeclined, setShowDeclined] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const load = useCallback(async () => {
    const list = () => supabase.from('join_requests').select(JOIN_REQUEST_COLUMNS, { count: 'exact' }).eq('company_id', companyId)
    const [w, d, people, br, ba, ranks] = await Promise.all([
      list().or(TO_DECIDE).order('created_at', { ascending: false }).order('position').limit(SHOWN),
      list().eq('status', 'declined').order('decided_at', { ascending: false }).limit(DECLINED_SHOWN),
      readAllRows<KnownPerson>((from, to) => supabase.from('profiles').select('id, full_name, date_of_birth, phone, guardian_phone, archived_at')
        .eq('company_id', companyId).eq('role', 'client').order('id').range(from, to)),
      supabase.from('branches').select('id, name').eq('company_id', companyId),
      loadBatches(supabase, companyId),
      gradingOn(company) ? supabase.from('belt_ranks').select(BELT_RANK_COLUMNS).eq('company_id', companyId) : null,
    ])
    // Without the students there is no "already in your list" warning, so nothing is shown as if checked
    if (w.error || d.error || people.error || br.error || ba.error || ranks?.error) { setFailed(true); return }
    setFailed(false)
    setData({
      forms: (w.data || []) as JoinRequest[], total: w.count ?? 0, declined: (d.data || []) as JoinRequest[], people: people.data,
      branches: Object.fromEntries((br.data || []).map(b => [b.id, b.name])),
      batches: Object.fromEntries(ba.data.map(b => [b.id, b])),
      belts: Object.fromEntries(((ranks?.data || []) as BeltRank[]).map(r => [r.id, beltLabel(r)])),
    })
  }, [companyId, company])
  useEffect(() => { void (async () => { await load() })() }, [load])

  const decide = async (form: JoinRequest, action: 'decline' | 'restore') => {
    if (busy) return
    setBusy(true)
    setError('')
    try {
      const res = await fetch('/api/parent-form', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action, id: form.id }) })
      const body = await res.json()
      if (res.ok) onToast(action === 'decline' ? 'Form declined' : 'Form is waiting again')
      else setError(body.error || "Couldn't save. Please try again")
      setAsking(null)
      await load()
    } catch { setError("Couldn't save. Check your internet and try again") }
    setBusy(false)
  }

  const plain = 'min-h-[44px] rounded-xl border border-gray-700 text-gray-200 hover:border-gray-500 text-sm font-medium px-3 disabled:opacity-50'
  if (failed) return (
    <div className="text-sm text-gray-400" role="alert">Couldn&apos;t load the forms. <button type="button" onClick={() => load()} className="underline min-h-[44px]">Try again</button></div>
  )
  if (!data) return <div className="h-24 rounded-2xl bg-gray-900 border border-gray-800 animate-pulse" aria-label="Loading" />

  // Every dojo student is a PT client, so both limits count the same people. Waiting forms use no place.
  const active = data.people.filter(p => !p.archived_at).length
  const limit = Math.min(company.client_limit || 50, company.pt_limit ?? Infinity)
  const full = active >= limit
  const today = localDateIso()
  const day = (iso: string) => formatDate(iso, country, 'medium')

  return (
    <section data-testid="waiting-forms">
      <h2 className="text-sm font-semibold">Forms waiting ({data.total})</h2>
      {full && data.total > 0 && (
        <p data-testid="forms-full" className="mt-2 text-sm text-amber-300">All your {limit} student places are used. Archive a student who left, or contact CoachBoard for more places. The forms stay here.</p>
      )}
      {error && <p role="alert" className="mt-2 text-sm text-red-400">{error}</p>}
      {data.total === 0 ? <p className="mt-1 text-sm text-gray-500">None right now.</p> : (
        <ul className="mt-2 space-y-2">
          {data.forms.map(f => {
            const { same, family } = matches(f, data.people, country)
            const twice = matches(f, data.forms, country).same
            const batch = f.batch_id ? data.batches[f.batch_id] : undefined
            const branch = f.branch_id ? data.branches[f.branch_id] : undefined
            const isOpen = open === f.id
            const rows: [string, string][] = [
              ['Date of birth', `${day(f.date_of_birth)} (${ageText(ageOf(f, today))})`],
              ['Gender', f.gender || ''],
              ['Medical', f.medical_conditions || 'None'],
              ...(f.for_self ? [['WhatsApp', displayPhone(f.phone, country)]] as [string, string][]
                : [['Parent', [f.guardian_name, f.guardian_relation].filter(Boolean).join(', ')], ['WhatsApp', displayPhone(f.guardian_phone, country)]] as [string, string][]),
              ['Batch', batch ? [Object.keys(data.branches).length > 1 ? branch : '', batch.name, batchWhen(batch, country)].filter(Boolean).join(' · ') : `${branch ? `${branch} · ` : ''}Not sure`],
              ['Training', trainingText(f, f.rank_id ? data.belts[f.rank_id] || '' : '', country)],
            ]
            return (
              <li key={f.id} data-testid="waiting-form" data-name={f.full_name} className="bg-gray-900 border border-gray-800 rounded-xl">
                <button type="button" onClick={() => { setOpen(isOpen ? null : f.id); setAsking(null) }} aria-expanded={isOpen}
                  className="w-full px-4 py-3 flex items-baseline justify-between gap-3 text-left">
                  <span className="min-w-0">
                    <span className="block text-sm text-white truncate">{f.full_name}</span>
                    <span className="block text-xs text-gray-500 truncate">{ageText(ageOf(f, today))}{f.for_self ? ' · Adult student' : ` · Parent: ${f.guardian_name}`}</span>
                    {same.length > 0 && <span className="block text-xs text-amber-300">Looks like someone already in your list</span>}
                    {twice.length > 0 && <span className="block text-xs text-amber-300">Sent more than once</span>}
                  </span>
                  <span className="text-xs text-gray-500 shrink-0">{formatDate(f.created_at, country, 'dayMonth')} <span aria-hidden="true">{isOpen ? '▴' : '▾'}</span></span>
                </button>
                {isOpen && (
                  <div className="px-4 pb-4 space-y-3">
                    {same.map(p => (
                      <div key={p.id} data-testid="already-listed" className="rounded-lg border border-amber-700 bg-amber-950/40 px-3 py-2 text-sm text-amber-200">
                        Looks like {p.full_name}, already in your list{p.archived_at ? ' (archived)' : ''}. {p.archived_at ? 'If they are coming back, restore them there and decline this form.' : 'If it is the same student, decline this form.'}
                        <button type="button" onClick={() => router.push(`/company/client/${p.id}`)} className="block underline min-h-[40px]">Open {p.full_name}</button>
                      </div>
                    ))}
                    {twice.length > 0 && <p className="text-sm text-amber-200">Another form waiting looks like the same student. Add one and decline the other.</p>}
                    {family.length > 0 && <p className="text-sm text-gray-400">Same phone as {family.map(p => p.full_name).join(', ')}: probably a brother or sister.</p>}
                    <dl className="text-sm space-y-1.5">
                      {rows.filter(([, v]) => v).map(([k, v]) => (
                        <div key={k} className="flex gap-3"><dt className="w-28 shrink-0 text-gray-500">{k}</dt><dd className="text-gray-200 min-w-0 break-words whitespace-pre-line">{v}</dd></div>
                      ))}
                    </dl>
                    {asking === f.id ? (
                      <div className="space-y-2">
                        <p className="text-sm text-gray-300">Decline this form? The parent isn&apos;t told. You can put it back later.</p>
                        <div className="grid grid-cols-2 gap-2">
                          <button type="button" onClick={() => setAsking(null)} className={plain}>Keep it</button>
                          <button type="button" onClick={() => decide(f, 'decline')} disabled={busy} data-testid="decline-yes"
                            className="min-h-[44px] rounded-xl bg-red-600 hover:bg-red-500 text-sm font-semibold px-3 disabled:opacity-50">{busy ? 'Declining…' : 'Decline'}</button>
                        </div>
                      </div>
                    ) : (
                      <div className="grid grid-cols-2 gap-2">
                        <button type="button" onClick={() => setAsking(f.id)} data-testid="decline-form" className={plain}>Decline</button>
                        <button type="button" onClick={() => router.push(`/company?fromForm=${f.id}`)} disabled={full} data-testid="approve-form"
                          className="min-h-[44px] rounded-xl bg-orange-500 hover:bg-orange-600 text-sm font-semibold px-3 disabled:opacity-50">Check and add</button>
                      </div>
                    )}
                  </div>
                )}
              </li>
            )
          })}
        </ul>
      )}
      {data.total > data.forms.length && <p className="mt-2 text-xs text-gray-500">Showing the newest {data.forms.length}.</p>}
      {data.declined.length > 0 && (
        <div className="mt-4">
          <button type="button" onClick={() => setShowDeclined(!showDeclined)} aria-expanded={showDeclined} data-testid="show-declined"
            className="text-sm text-gray-400 underline min-h-[44px]">{showDeclined ? 'Hide declined forms' : 'Show declined forms'}</button>
          {showDeclined && (
            <ul className="space-y-2">
              {data.declined.map(f => (
                <li key={f.id} data-testid="declined-form" data-name={f.full_name} className="bg-gray-900 border border-gray-800 rounded-xl px-4 py-2 flex items-center justify-between gap-3">
                  <span className="min-w-0">
                    <span className="block text-sm text-gray-300 truncate">{f.full_name}</span>
                    <span className="block text-xs text-gray-500">Sent {formatDate(f.created_at, country, 'dayMonth')}</span>
                  </span>
                  <button type="button" onClick={() => decide(f, 'restore')} disabled={busy} className={plain}>Put back</button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </section>
  )
}
