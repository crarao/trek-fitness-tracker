'use client'

// CoachBoard payments for one company (super admin only; db/2026-12-06-subscription-payments.md, rules in
// lib/subscription-payments.ts). Used in Super Admin → Companies → Edit. Saves straight away (not with Save Changes).
// Add / edit a payment (amount, date paid, period covered, method, reference, note the gym sees too). Saving can also
// move the company's subscription end (companies.trial_end) to the period's last day. Wrong entries are voided
// (voided_at), never deleted (CLAUDE.md Rule #1). The gym sees the same list read-only on /company/billing.

import { useEffect, useState } from 'react'
import { supabase } from '@/lib/supabase'
import { type Country, formatDate, localDateIso } from '@/lib/locale'
import { CURRENCIES, formatMoney, normalizeCurrency } from '@/lib/currency'
import {
  type SubscriptionPayment, type PaymentDraft, SUBSCRIPTION_PAYMENT_COLUMNS, PAYMENT_METHODS, DURATION_MONTHS,
  methodLabel, periodEndFor, durationText, durationMonths, nextPeriodStart, paymentProblem, paymentFields, draftFrom,
} from '@/lib/subscription-payments'

const INPUT = 'w-full bg-gray-800 text-white rounded-lg px-3 py-2 outline-none focus:ring-2 focus:ring-orange-500 border border-gray-700 text-sm placeholder-gray-500'
const BTN = 'text-xs text-gray-300 border border-gray-700 hover:border-gray-500 px-3 py-1.5 rounded-lg'
const LABEL = 'text-xs text-gray-500 mb-1 block'

type CompanyBits = { id: string; currency?: string | null; trial_end?: string | null }
type SubscriptionFields = { trial_end: string; is_trial: boolean; is_active: boolean }

export default function SubscriptionPaymentsEditor({ company, country, onCompanyChange, onSaved }: {
  company: CompanyBits
  country: Country
  onCompanyChange?: (fields: SubscriptionFields) => void   // keep the edit panel's copy in step
  onSaved?: (text: string, kind?: 'success' | 'error') => void
}) {
  const today = localDateIso()
  const [rows, setRows] = useState<SubscriptionPayment[] | null>(null)
  const [missing, setMissing] = useState(false)
  const [draft, setDraft] = useState<(PaymentDraft & { id: string | null }) | null>(null)
  const [extend, setExtend] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [showVoided, setShowVoided] = useState(false)

  useEffect(() => {
    let live = true
    ;(async () => {
      const { data, error } = await supabase.from('subscription_payments').select(SUBSCRIPTION_PAYMENT_COLUMNS)
        .eq('company_id', company.id).order('period_start', { ascending: false }).order('paid_on', { ascending: false })
      if (!live) return
      if (error) { setMissing(true); setRows([]); return }
      setRows((data || []) as SubscriptionPayment[])
    })()
    return () => { live = false }
  }, [company.id])

  const base = normalizeCurrency(company.currency)
  const live = (rows || []).filter(p => !p.voided_at)
  const voided = (rows || []).filter(p => p.voided_at)

  const startNew = () => {
    const last = live[0]
    const start = nextPeriodStart(live, today)
    setDraft({
      id: null, amount: last ? String(last.amount) : '', currency: last?.currency || base, paid_on: today,
      period_start: start, period_end: periodEndFor(start, last ? durationMonths(last.period_start, last.period_end) || 1 : 1),
      method: last?.method || 'upi', reference: '', note: '',
    })
    setExtend(true)
    setError('')
  }

  const save = async () => {
    if (!draft || saving) return
    const problem = paymentProblem(draft)
    if (problem) { setError(problem); return }
    setSaving(true)
    setError('')
    const fields = paymentFields(draft)
    // .select() so a save blocked by the rules (0 rows, no error) isn't reported as saved
    const { data, error } = draft.id
      ? await supabase.from('subscription_payments').update(fields).eq('id', draft.id).eq('company_id', company.id).select(SUBSCRIPTION_PAYMENT_COLUMNS)
      : await supabase.from('subscription_payments').insert({ ...fields, company_id: company.id }).select(SUBSCRIPTION_PAYMENT_COLUMNS)
    if (error || !data?.length) {
      setSaving(false)
      setError(error ? 'Could not save: ' + error.message : "Couldn't save: not allowed for this login")
      return
    }
    const row = data[0] as SubscriptionPayment
    setRows(l => (draft.id ? (l || []).map(p => (p.id === row.id ? row : p)) : [row, ...(l || [])])
      .sort((a, b) => b.period_start.localeCompare(a.period_start) || b.paid_on.localeCompare(a.paid_on)))
    let msg = draft.id ? 'Payment saved ✓' : 'Payment added ✓'
    if (extend && moves) {
      const sub = { trial_end: row.period_end, is_trial: false, is_active: true }
      const res = await supabase.from('companies').update(sub).eq('id', company.id).select('id')
      if (res.error || !res.data?.length) {
        onSaved?.('Payment saved, but the subscription end did not change: ' + (res.error?.message || 'not allowed'), 'error')
        setSaving(false)
        setDraft(null)
        return
      }
      onCompanyChange?.(sub)
      msg += ` · subscription until ${formatDate(row.period_end, country, 'medium')}`
    }
    setSaving(false)
    setDraft(null)
    onSaved?.(msg)
  }

  const setVoid = async (p: SubscriptionPayment, voidIt: boolean) => {
    const { data: { session } } = await supabase.auth.getSession()
    const { data, error } = await supabase.from('subscription_payments')
      .update(voidIt ? { voided_at: new Date().toISOString(), voided_by: session?.user.id ?? null } : { voided_at: null, voided_by: null })
      .eq('id', p.id).eq('company_id', company.id).select(SUBSCRIPTION_PAYMENT_COLUMNS)
    if (error || !data?.length) { onSaved?.(error ? 'Could not save: ' + error.message : "Couldn't save: not allowed for this login", 'error'); return }
    setRows(l => (l || []).map(x => (x.id === p.id ? (data[0] as SubscriptionPayment) : x)))
    onSaved?.(voidIt ? 'Payment voided: the gym no longer sees it' : 'Payment restored')
  }

  // Does saving move the subscription end? Only forward (or when there's none)
  const moves = !!draft?.period_end && (!company.trial_end || draft.period_end > company.trial_end)
  const months = draft ? durationMonths(draft.period_start, draft.period_end) : null

  if (rows === null) return <p className="text-xs text-gray-500">Loading payments…</p>
  if (missing) return <p className="text-xs text-gray-500">Payments aren&apos;t set up yet (run db/2026-12-06-subscription-payments.md).</p>

  const form = (d: PaymentDraft & { id: string | null }) => (
    <div className="space-y-2.5 bg-gray-800/40 border border-gray-700 rounded-xl p-3" data-testid="payment-form">
      <div className="grid grid-cols-3 gap-2">
        <div className="col-span-2">
          <label className={LABEL}>Amount paid</label>
          <input type="number" inputMode="decimal" min={0} step="any" value={d.amount} autoFocus aria-label="Amount paid"
            onChange={e => setDraft({ ...d, amount: e.target.value })} className={INPUT} placeholder="4000" />
        </div>
        <div>
          <label className={LABEL}>Currency</label>
          <select value={d.currency} onChange={e => setDraft({ ...d, currency: e.target.value })} className={INPUT} aria-label="Currency">
            {CURRENCIES.map(c => <option key={c.code} value={c.code}>{c.code}</option>)}
          </select>
        </div>
      </div>
      <div className="grid grid-cols-2 gap-2">
        <div>
          <label className={LABEL}>Paid on</label>
          <input type="date" value={d.paid_on} onChange={e => setDraft({ ...d, paid_on: e.target.value })} className={INPUT} aria-label="Paid on" />
        </div>
        <div>
          <label className={LABEL}>Method</label>
          <select value={d.method} onChange={e => setDraft({ ...d, method: e.target.value })} className={INPUT} aria-label="Method">
            <option value="">—</option>
            {PAYMENT_METHODS.map(m => <option key={m.value} value={m.value}>{m.label}</option>)}
          </select>
        </div>
      </div>
      <div>
        <label className={LABEL}>Covers</label>
        <div className="flex flex-wrap gap-1.5 mb-2">
          {DURATION_MONTHS.map(n => (
            <button key={n} type="button" aria-pressed={months === n}
              onClick={() => setDraft({ ...d, period_end: periodEndFor(d.period_start || today, n), period_start: d.period_start || today })}
              className={`text-xs px-3 py-1.5 rounded-full border ${months === n ? 'bg-orange-500/20 border-orange-500 text-orange-300' : 'border-gray-700 text-gray-400'}`}>
              {n === 12 ? '1 year' : n === 1 ? '1 month' : `${n} months`}
            </button>
          ))}
        </div>
        <div className="grid grid-cols-2 gap-2">
          <div>
            <label className={LABEL}>From</label>
            <input type="date" value={d.period_start} aria-label="Period from"
              onChange={e => {
                const start = e.target.value
                // keep the chosen length when the start moves
                setDraft({ ...d, period_start: start, period_end: months && start ? periodEndFor(start, months) : d.period_end })
              }} className={INPUT} />
          </div>
          <div>
            <label className={LABEL}>To (last day)</label>
            <input type="date" value={d.period_end} min={d.period_start} aria-label="Period to"
              onChange={e => setDraft({ ...d, period_end: e.target.value })} className={INPUT} />
          </div>
        </div>
        {d.period_start && d.period_end && d.period_end >= d.period_start && (
          <p className="text-xs text-gray-500 mt-1">{durationText(d.period_start, d.period_end)}</p>
        )}
      </div>
      <div>
        <label className={LABEL}>Reference (optional)</label>
        <input value={d.reference} maxLength={80} placeholder="UTR / invoice no." aria-label="Reference"
          onChange={e => setDraft({ ...d, reference: e.target.value })} className={INPUT} />
      </div>
      <div>
        <label className={LABEL}>Note (optional) <span className="text-gray-600">— the gym sees it</span></label>
        <input value={d.note} maxLength={300} placeholder="e.g. Pro plan, 100 PT clients" aria-label="Note"
          onChange={e => setDraft({ ...d, note: e.target.value })} className={INPUT} />
      </div>
      {moves && (
        <label className="flex items-start gap-2 text-xs text-gray-300">
          <input type="checkbox" checked={extend} onChange={e => setExtend(e.target.checked)} className="mt-0.5 accent-orange-500" />
          <span>Update the subscription: paid, active, ends {formatDate(d.period_end, country, 'medium')}
            {company.trial_end ? <span className="text-gray-500"> (now {formatDate(company.trial_end, country, 'medium')})</span> : null}</span>
        </label>
      )}
      {error && <p className="text-xs text-red-400">{error}</p>}
      <div className="flex gap-2">
        <button type="button" onClick={save} disabled={saving} data-testid="payment-save"
          className="text-xs bg-orange-500 hover:bg-orange-600 disabled:opacity-50 text-white font-medium px-4 py-1.5 rounded-lg">
          {saving ? 'Saving…' : d.id ? 'Save payment' : 'Add payment'}
        </button>
        <button type="button" onClick={() => { setDraft(null); setError('') }} className={BTN}>Cancel</button>
      </div>
    </div>
  )

  const line = (p: SubscriptionPayment) => (
    <div key={p.id} className={`flex justify-between items-start gap-3 bg-gray-800/50 rounded-xl px-3 py-2.5 ${p.voided_at ? 'opacity-50' : ''}`}>
      <div className="min-w-0">
        <p className={`text-sm text-white ${p.voided_at ? 'line-through' : ''}`}>
          {formatMoney(Number(p.amount), p.currency)}
          <span className="text-gray-400"> · {durationText(p.period_start, p.period_end)}</span>
        </p>
        <p className="text-xs text-gray-400">
          {formatDate(p.period_start, country, 'medium')} – {formatDate(p.period_end, country, 'medium')}
        </p>
        <p className="text-xs text-gray-500">
          Paid {formatDate(p.paid_on, country, 'medium')}{p.method ? ` · ${methodLabel(p.method)}` : ''}{p.reference ? ` · ${p.reference}` : ''}
        </p>
        {p.note && <p className="text-xs text-gray-500 italic">{p.note}</p>}
      </div>
      <div className="flex gap-1.5 shrink-0">
        {p.voided_at ? (
          <button type="button" onClick={() => setVoid(p, false)} className={BTN}>Restore</button>
        ) : (
          <>
            <button type="button" onClick={() => { setDraft({ id: p.id, ...draftFrom(p) }); setExtend(true); setError('') }} className={BTN}>Edit</button>
            <button type="button" onClick={() => setVoid(p, true)} className="text-xs text-red-400 border border-red-900 hover:border-red-500 px-3 py-1.5 rounded-lg">Void</button>
          </>
        )}
      </div>
    </div>
  )

  return (
    <div className="space-y-2" data-testid="payments-editor">
      {draft && !draft.id && form(draft)}
      {!draft && (
        <button type="button" onClick={startNew} data-testid="payment-add"
          className="text-xs text-orange-400 border border-orange-900 hover:border-orange-500 px-3 py-1.5 rounded-lg">
          + Add payment
        </button>
      )}
      {live.length === 0 && !draft && <p className="text-xs text-gray-500">No payments recorded yet.</p>}
      {live.map(p => (draft?.id === p.id ? <div key={p.id}>{form(draft)}</div> : line(p)))}
      {voided.length > 0 && (
        <button type="button" onClick={() => setShowVoided(v => !v)} className="text-xs text-gray-500 underline">
          {showVoided ? 'Hide' : 'Show'} voided ({voided.length})
        </button>
      )}
      {showVoided && voided.map(line)}
    </div>
  )
}
