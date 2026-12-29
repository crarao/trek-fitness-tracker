'use client'

// Paid sheet (Payments v1, #139): the one way to take a fee, for every company type. Opened from Fees to collect /
// Balances due, the member list and the person's page. Two uses:
//   people:  a new fee period each (siblings on one parent phone go on one receipt)
//   balance: what is left on one period
// Saves through rpc('record_payment') (lib/payments-load.ts). The request id is made when the sheet opens, so a double
// tap or a retry never saves twice.

import { useEffect, useState } from 'react'
import { supabase } from '@/lib/supabase'
import { type Country, formatDate, normalizeCountry, parseDate } from '@/lib/locale'
import { CURRENCIES, currencySymbol, formatMoneyExact, normalizeCurrency } from '@/lib/currency'
import { localNow } from '@/lib/staff-attendance'
import { PLAN_TYPES, latestMembership, planEndDate, renewalDraft } from '@/lib/dojo-home'
import { type Balance, type FeePeriod, type PayDraft, type PayDraftLine, defaultMode, parseAmount, payingTotal, paymentPayload,
  paymentProblem, periodLabel, toMinor } from '@/lib/payments'
import { newRequestId, recordPayment, usedReference, type SavedPayment } from '@/lib/payments-load'
import { type GuardianFields } from '@/lib/guardian'
import { type ReceiptShare } from '@/lib/receipts'
import PaymentFields, { type PaymentFieldsValue, UsedRefWarning, lastMode, rememberMode } from '@/app/payment-fields'

// Phone and parent (GuardianFields): who the receipt goes to
export type PaidPerson = GuardianFields & { id: string; full_name: string; currency?: string | null; memberships: FeePeriod[] }
export type PaidSheetFor = { people: PaidPerson[] } | { person: PaidPerson; balance: Balance }

type Line = { id: string; on: boolean; plan_type: string; price: string; paying: string; payingTouched: boolean; start_date: string; end_date: string }

const input = 'mt-1 w-full min-w-0 bg-gray-800 border border-gray-700 rounded-lg px-2 py-2 text-sm text-white outline-none focus:ring-2 focus:ring-orange-500'

export default function PaidSheet({ target, country, currency, allowedCurrencies, onClose, onSaved }: {
  target: PaidSheetFor
  country: Country | null
  currency: string | null              // the company's base currency
  allowedCurrencies: string[]          // more than one = a currency picker
  onClose: (maybeSaved: boolean) => void   // true: no answer came back, so reload what is on screen
  onSaved: (saved: SavedPayment, info: { newPeriods: boolean; text: string; share: ReceiptShare | null }) => void   // share: null = not paid yet, no receipt
}) {
  const balance = 'balance' in target ? target.balance : null
  const people = 'people' in target ? target.people : [target.person]
  const base = normalizeCurrency(currency)
  const [requestId] = useState(newRequestId)
  const [today] = useState(() => localNow(normalizeCountry(country)).date)

  // One receipt, one currency: the first person's last one, if the company still takes it
  const lastOf = (p: PaidPerson) => latestMembership(p.memberships)
  const lastCurrency = (p: PaidPerson) => normalizeCurrency(lastOf(p)?.currency || p.currency || base)
  const taken = (c: string) => c === base || allowedCurrencies.includes(c)
  const [cur, setCur] = useState<string>(() => {
    if (balance) return normalizeCurrency(balance.period.currency || base)
    const c = lastCurrency(people[0])
    return taken(c) ? c : base
  })
  const [lines, setLines] = useState<Line[]>(() => balance ? [] : people.map(p => {
    const d = renewalDraft(lastOf(p), parseDate(today) ?? new Date())
    // An amount in another currency is not carried over
    const price = lastCurrency(p) === cur ? d.amount : ''
    return { id: p.id, on: true, plan_type: d.plan_type, price, paying: price, payingTouched: false, start_date: d.start_date, end_date: d.end_date }
  }))
  const [payingBalance, setPayingBalance] = useState(balance ? String(balance.due) : '')
  const [pay, setPay] = useState<PaymentFieldsValue>(() => ({ paidOn: today, mode: defaultMode(country, lastMode()), ref: '' }))
  const [problem, setProblem] = useState('')
  const [used, setUsed] = useState<{ receipt_no: string; issued_on: string } | null>(null)
  const [saving, setSaving] = useState(false)
  const [unknown, setUnknown] = useState(false)   // no answer: only the very same save may be sent again
  const [touched, setTouched] = useState(false)

  const edit = () => { setTouched(true); setProblem('') }
  const setLine = (id: string, patch: Partial<Line>) => {
    edit()
    setLines(ls => ls.map(l => {
      if (l.id !== id) return l
      const next = { ...l, ...patch }
      if (patch.price !== undefined && !l.payingTouched) next.paying = patch.price
      if (patch.plan_type || patch.start_date) next.end_date = planEndDate(next.start_date, next.plan_type)
      return next
    }))
  }

  const picked = lines.filter(l => l.on)
  const draftLines: PayDraftLine[] = balance
    ? [{ membership_id: balance.period.id, due: balance.due, paying: payingBalance }]
    : picked.map(l => ({ profile_id: l.id, plan_type: l.plan_type, start_date: l.start_date, end_date: l.end_date, price: l.price, paying: l.paying }))
  const draft: PayDraft = { lines: draftLines, currency: cur, paidOn: pay.paidOn, mode: pay.mode, ref: pay.ref }
  const total = payingTotal(draftLines)
  const money = (n: number) => formatMoneyExact(n, cur)

  const save = async (evenIfUsed = false) => {
    if (saving) return
    const p = paymentProblem(draft, today)
    if (p) { setProblem(p); return }
    setSaving(true)
    setProblem('')
    if (!evenIfUsed && !unknown && total > 0 && pay.mode !== 'cash') {
      const hit = await usedReference(supabase, pay.ref)
      if (hit) { setUsed(hit); setSaving(false); return }
    }
    const result = await recordPayment(supabase, paymentPayload(requestId, draft))
    setSaving(false)
    if (result.status === 'unknown') { setUnknown(true); return }
    setUnknown(false)
    if (result.status === 'refused') { setProblem(result.message); return }
    if (total > 0) rememberMode(pay.mode)
    const names = balance ? people[0].full_name.split(' ')[0]
      : picked.length > 1 ? `${picked.length} people` : people.find(x => x.id === picked[0].id)!.full_name.split(' ')[0]
    // Who and which period, for the WhatsApp message: only the lines something was paid on
    const paidFor = balance
      ? [{ person: people[0], start: balance.period.start_date, end: balance.period.end_date }]
      : picked.filter(l => parseAmount(l.paying)).map(l => ({ person: people.find(x => x.id === l.id)!, start: l.start_date, end: l.end_date }))
    const { receipt_no, share_token } = result.saved
    onSaved(result.saved, {
      newPeriods: !balance,
      share: receipt_no && share_token && paidFor.length ? {
        receipt_no, share_token, total, currency: cur, person: paidFor[0].person,
        lines: paidFor.map(l => ({ name: l.person.full_name, period: periodLabel(l.start, l.end, country) })),
      } : null,
      text: total > 0 ? `${money(total)} saved ✓ ${names}` : `Saved ✓ ${names} · not paid yet`,
    })
  }

  const close = () => { if (!saving) onClose(unknown) }
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && !saving) onClose(unknown) }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [saving, unknown, onClose])

  const stays = (price: number | null, paying: string) => {
    const now = parseAmount(paying)
    if (price === null || now === null || now >= price) return null
    return <p className="text-xs text-amber-300 mt-2" data-testid="pay-stays-due">{money((price - now) / 100)} stays due{now === 0 ? ' · saved as not paid yet' : ''}</p>
  }

  return (
    <div className="fixed inset-0 z-50 bg-black/60 flex items-end justify-center" onClick={() => { if (!touched && !unknown) close() }}>
      <div role="dialog" aria-modal="true" aria-label="Fee received" data-testid="mark-paid-sheet" onClick={e => e.stopPropagation()}
        className="w-full max-w-lg bg-gray-900 border-t border-gray-700 rounded-t-2xl flex flex-col max-h-[90dvh]">
        <div className="px-4 pt-4 pb-3">
          <h2 className="text-base font-semibold text-white">{balance ? 'Balance received' : 'Fee received'}</h2>
        </div>
        <div className="px-4 pb-4 flex-1 min-h-0 overflow-y-auto">
        <fieldset disabled={saving || unknown} className="min-w-0 space-y-4">
          {balance ? (
            <div className="rounded-xl border border-gray-700 p-3">
              <p className="text-sm text-white">{people[0].full_name}</p>
              <p className="text-xs text-gray-400 mt-0.5">
                {balance.period.plan_type} · {periodLabel(balance.period.start_date, balance.period.end_date, country)} · {money(balance.price)} fee, {money(balance.paid)} paid
              </p>
              <label className="block text-xs text-gray-400 mt-2">Paying now ({currencySymbol(cur)})
                <input type="number" inputMode="decimal" min="0" step="any" value={payingBalance} data-testid="paying-now"
                  onChange={e => { edit(); setPayingBalance(e.target.value) }} className={input} />
              </label>
              {(parseAmount(payingBalance) ?? 0) > 0 && stays(toMinor(balance.due), payingBalance)}
            </div>
          ) : (
            <>
              {allowedCurrencies.length > 1 && (
                <label className="block text-xs text-gray-400">Currency
                  <select value={cur} data-testid="pay-currency" onChange={e => { edit(); setCur(e.target.value) }} className={input}>
                    {CURRENCIES.filter(c => taken(c.code)).map(c => <option key={c.code} value={c.code}>{c.label}</option>)}
                  </select>
                </label>
              )}
              <ul className="space-y-3">
                {lines.map(l => {
                  const person = people.find(p => p.id === l.id)!
                  const lastEnd = lastOf(person)?.end_date?.slice(0, 10)
                  return (
                    <li key={l.id} className={`rounded-xl border p-3 ${l.on ? 'border-gray-700' : 'border-gray-800 opacity-60'}`}>
                      {lines.length > 1 ? (
                        <label className="flex items-center gap-2 text-sm text-white min-h-[32px]">
                          <input type="checkbox" checked={l.on} onChange={e => setLine(l.id, { on: e.target.checked })} className="w-5 h-5 accent-orange-500" />
                          {person.full_name}
                        </label>
                      ) : <p className="text-sm text-white">{person.full_name}</p>}
                      {l.on && (<>
                        <div className="grid grid-cols-2 gap-2 mt-2">
                          <label className="text-xs text-gray-400 min-w-0">Plan
                            <select value={l.plan_type} onChange={e => setLine(l.id, { plan_type: e.target.value })} className={input}>
                              {PLAN_TYPES.map(t => <option key={t} value={t}>{t}</option>)}
                            </select>
                          </label>
                          <label className="text-xs text-gray-400 min-w-0">Paid from
                            <input type="date" value={l.start_date} data-testid="paid-from"
                              onChange={e => { if (e.target.value) setLine(l.id, { start_date: e.target.value }) }} className={input} />
                          </label>
                          <label className="text-xs text-gray-400 min-w-0">Amount ({currencySymbol(cur)})
                            <input type="number" inputMode="decimal" min="0" step="any" value={l.price} data-testid="pay-amount"
                              onChange={e => setLine(l.id, { price: e.target.value })} className={input} />
                          </label>
                          <label className="text-xs text-gray-400 min-w-0">Paying now ({currencySymbol(cur)})
                            <input type="number" inputMode="decimal" min="0" step="any" value={l.paying} data-testid="paying-now"
                              onChange={e => setLine(l.id, { paying: e.target.value, payingTouched: true })} className={input} />
                          </label>
                        </div>
                        {stays(parseAmount(l.price), l.paying)}
                        <p className="text-xs text-gray-400 mt-2">
                          For {formatDate(l.start_date, country, 'dayMonth')} → {formatDate(l.end_date, country, 'medium')}
                        </p>
                        {/* The last fee's end, so a late payer can be paid from the day it ended */}
                        {lastEnd && lastEnd !== l.start_date && (
                          <p className="text-xs text-gray-500 mt-1">Last fee ended {formatDate(lastEnd, country, 'medium')}
                            <button type="button" onClick={() => setLine(l.id, { start_date: lastEnd })}
                              className="ml-2 text-orange-400 underline underline-offset-2">Pay from then</button></p>
                        )}
                      </>)}
                    </li>
                  )
                })}
              </ul>
            </>
          )}
          {total > 0 && <PaymentFields value={pay} today={today} country={country} onChange={patch => { edit(); setUsed(null); setPay(v => ({ ...v, ...patch })) }} />}
        </fieldset>
        </div>
        {/* Always on screen: the rest scrolls */}
        <div className="px-4 pt-3 pb-5 border-t border-gray-800 space-y-3">
          {problem && <p role="alert" data-testid="pay-problem" className="text-sm text-red-400">{problem}</p>}
          {unknown && <p role="alert" data-testid="pay-unknown" className="text-sm text-amber-300">No answer from the server. Check your connection and tap Try again: it is never saved twice.</p>}
          {used && <UsedRefWarning used={used} country={country} />}
          <div className="flex gap-2">
            <button type="button" onClick={used ? () => setUsed(null) : close} disabled={saving}
              className="flex-1 min-h-[44px] rounded-xl border border-gray-700 text-sm text-gray-300 disabled:opacity-50">{used ? 'Change it' : unknown ? 'Close' : 'Cancel'}</button>
            <button type="button" data-testid={used ? 'mark-paid-anyway' : 'mark-paid-save'} onClick={() => save(!!used)} disabled={saving || !draftLines.length}
              className="flex-[2] min-h-[44px] rounded-xl bg-orange-500 hover:bg-orange-600 disabled:opacity-50 text-sm font-semibold text-white">
              {saving ? 'Saving…' : unknown ? 'Try again' : used ? 'Save anyway' : total > 0 ? `Save payment · ${money(total)}` : picked.some(l => parseAmount(l.price)) ? 'Save, not paid yet' : 'Save payment'}
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
