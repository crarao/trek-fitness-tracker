'use client'

// Payment history on a person's page (Payments v1 PR 4, #139): every payment with its receipt, void ones struck
// through with the reason. The owner can void; everyone who sees a receipt can send it again. The database decides
// what comes back: a manager without the money switch gets only the payments they took today.

import { useCallback, useEffect, useState } from 'react'
import { supabase } from '@/lib/supabase'
import { type Country, formatDate } from '@/lib/locale'
import { formatMoneyExact } from '@/lib/currency'
import { type GuardianFields } from '@/lib/guardian'
import { modeLabel, receiptPath } from '@/lib/receipts'
import { type HistoryReceipt, REASON_MAX, amountFor, cancellableLines, linePeriod, loadHistory, otherPayments, voidReceipt } from '@/lib/payment-history'
import ReceiptSheet from '@/app/receipt-sheet'

const SHOWN = 5
const small = 'inline-flex items-center min-h-[40px] px-3 rounded-lg border border-gray-700 text-xs text-gray-200'

export default function PaymentHistory({ person, country, currency, canVoid, onlyToday, version, onVoided }: {
  person: GuardianFields & { id: string; full_name: string }
  country: Country | null
  currency: string | null
  canVoid: boolean          // the owner
  onlyToday: boolean        // a manager without money
  version: number           // changes when payments were saved: read again
  onVoided: (text: string) => void
}) {
  const [rows, setRows] = useState<HistoryReceipt[] | null | undefined>(undefined)  // undefined = loading, null = failed
  const [all, setAll] = useState(false)
  const [sending, setSending] = useState<HistoryReceipt | null>(null)
  const [voiding, setVoiding] = useState<HistoryReceipt | null>(null)
  const stopSending = useCallback(() => setSending(null), [])
  const stopVoiding = useCallback(() => setVoiding(null), [])

  useEffect(() => {
    let live = true
    loadHistory(supabase, person.id).then(r => { if (live) setRows(r) })
    return () => { live = false }
  }, [person.id, version])

  if (rows === undefined || (onlyToday && !rows?.length)) return null
  const money = (n: number, r: HistoryReceipt) => formatMoneyExact(n, r.currency || currency)
  const shown = all ? rows ?? [] : (rows ?? []).slice(0, SHOWN)

  return (
    <div data-testid="payment-history" className="bg-gray-900 rounded-2xl p-5 border border-gray-800">
      <h2 className="text-xs text-gray-500 uppercase tracking-wider">{onlyToday ? 'Payments you took today' : 'Payment history'}</h2>
      {rows === null ? <p className="mt-3 text-sm text-amber-300">Payments couldn’t be loaded. Refresh to try again.</p>
        : !rows.length ? <p className="mt-3 text-sm text-gray-500">No payments yet.</p> : (
        <ul className="mt-1 divide-y divide-gray-800">
          {shown.map(r => {
            const mine = r.lines.filter(l => l.profile_id === person.id)
            const periods = mine.map(l => linePeriod(l, country)).filter(Boolean).join(', ')
            const others = r.lines.filter(l => l.profile_id !== person.id).map(l => (l.profiles?.full_name || '').split(' ')[0]).filter(Boolean)
            const details = [r.legacy ? '' : modeLabel(r.mode), r.mode_ref ? `Ref ${r.mode_ref}` : '', r.receipt_no || ''].filter(Boolean).join(' · ')
            return (
              <li key={r.id} data-testid="payment-row" data-receipt={r.receipt_no || ''} data-void={!!r.voided_at} className="py-3">
                <div className={`flex items-baseline justify-between gap-3 text-sm ${r.voided_at ? 'line-through text-gray-500' : 'text-white'}`}>
                  <span>{r.legacy ? 'Before receipts' : formatDate(r.issued_on, country, 'medium')}{periods && <span className={r.voided_at ? '' : 'text-gray-400'}> · {periods}</span>}</span>
                  <span className="font-semibold whitespace-nowrap">{money(amountFor(r, person.id), r)}</span>
                </div>
                {details && <p className="mt-0.5 text-xs text-gray-500 break-words">{details}</p>}
                {others.length > 0 && <p className="mt-0.5 text-xs text-gray-500">On one receipt with {others.join(', ')} · {money(r.total, r)} in all</p>}
                {r.voided_at && <p data-testid="payment-void-reason" className="mt-1 text-xs text-red-300 break-words">Void{r.void_reason ? `: ${r.void_reason}` : ''}</p>}
                {(r.share_token || (canVoid && !r.voided_at)) && (
                  <div className="mt-2 flex gap-2">
                    {r.share_token && (r.voided_at
                      ? <a href={receiptPath(r.share_token)} target="_blank" rel="noopener noreferrer" className={small}>View receipt</a>
                      : <button type="button" data-testid="payment-receipt" onClick={() => setSending(r)} className={small}>Receipt</button>)}
                    {canVoid && !r.voided_at && <button type="button" data-testid="payment-void" onClick={() => setVoiding(r)} className={`${small} text-red-300`}>Void</button>}
                  </div>
                )}
              </li>
            )
          })}
        </ul>
      )}
      {rows && rows.length > SHOWN && !all && (
        <button type="button" onClick={() => setAll(true)} data-testid="payment-history-all" className="w-full min-h-[44px] text-sm text-gray-300">Show all {rows.length}</button>
      )}

      {sending?.receipt_no && sending.share_token && (
        <ReceiptSheet country={country} onClose={stopSending}
          title={`${money(sending.total, sending)} · ${formatDate(sending.issued_on, country, 'medium')}`}
          share={{
            receipt_no: sending.receipt_no, share_token: sending.share_token, total: sending.total, currency: sending.currency || currency || 'INR', person,
            lines: sending.lines.map(l => ({ name: l.profiles?.full_name || person.full_name, period: linePeriod(l, country) })),
          }} />
      )}
      {voiding && <VoidSheet receipt={voiding} country={country} money={n => money(n, voiding)} onClose={stopVoiding}
        onDone={() => { const no = voiding.receipt_no; setVoiding(null); onVoided(no ? `Receipt ${no} voided ✓` : 'Payment voided ✓') }} />}
    </div>
  )
}

function VoidSheet({ receipt: r, country, money, onClose, onDone }: {
  receipt: HistoryReceipt
  country: Country | null
  money: (n: number) => string
  onClose: () => void
  onDone: () => void
}) {
  const [reason, setReason] = useState('')
  const [cancel, setCancel] = useState(true)
  const [others, setOthers] = useState<Set<string> | null | undefined>(undefined)  // undefined = loading, null = failed
  const [saving, setSaving] = useState(false)
  const [problem, setProblem] = useState('')

  useEffect(() => {
    let live = true
    otherPayments(supabase, r).then(o => { if (live) setOthers(o) })
    return () => { live = false }
  }, [r])
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && !saving) onClose() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [saving, onClose])

  const first = (l: HistoryReceipt['lines'][number]) => (l.profiles?.full_name || '').split(' ')[0]
  const several = r.lines.length > 1
  const label = (l: HistoryReceipt['lines'][number]) => `${several ? `${first(l)} ` : ''}${linePeriod(l, country)}`
  const cancellable = others ? cancellableLines(r, others) : []
  const willCancel = cancel && cancellable.length > 0
  // Periods that stay go back to unpaid for this amount
  const dueAgain = r.lines.filter(l => l.memberships && !l.memberships.cancelled_at && !(willCancel && cancellable.includes(l)))

  const save = async () => {
    if (saving) return
    if (!reason.trim()) { setProblem('Enter a reason'); return }
    setSaving(true)
    setProblem('')
    const p = await voidReceipt(supabase, r.id, reason, willCancel)
    setSaving(false)
    if (p) setProblem(p); else onDone()
  }

  return (
    <div className="fixed inset-0 z-50 bg-black/60 flex items-end justify-center">
      <div role="dialog" aria-modal="true" aria-label="Void receipt" data-testid="void-sheet"
        className="w-full max-w-lg bg-gray-900 border-t border-gray-700 rounded-t-2xl px-4 pt-5 pb-6 space-y-4 max-h-[90dvh] overflow-y-auto">
        <div>
          <p className="text-base font-semibold text-white">{r.receipt_no ? `Void receipt ${r.receipt_no}?` : 'Void this payment?'}</p>
          <p className="mt-1 text-sm text-gray-400">
            {money(r.total)} leaves your totals{r.receipt_no ? ', and the receipt will say VOID' : ''}. This can’t be undone.
            {several && ` It covers ${r.lines.map(first).join(' and ')}: all of it is voided.`}
          </p>
        </div>
        <label className="block text-xs text-gray-400">Reason
          <input type="text" value={reason} maxLength={REASON_MAX} disabled={saving} data-testid="void-reason" placeholder="e.g. Wrong amount"
            onChange={e => { setReason(e.target.value); setProblem('') }}
            className="mt-1 w-full bg-gray-800 border border-gray-700 rounded-lg px-3 py-2.5 text-sm text-white outline-none focus:ring-2 focus:ring-orange-500" />
        </label>
        {cancellable.length > 0 && (
          <label className="flex items-start gap-3 text-sm text-white">
            <input type="checkbox" checked={cancel} disabled={saving} data-testid="void-cancel-period" onChange={e => setCancel(e.target.checked)} className="mt-0.5 w-5 h-5 accent-orange-500 shrink-0" />
            <span>Also cancel {cancellable.map(label).join(' and ')}
              <span className="block text-xs text-gray-400 mt-0.5">The plan goes back to the one before it. Leave it ticked if you will enter the fee again.</span></span>
          </label>
        )}
        {others && dueAgain.length > 0 && (
          <p data-testid="void-due-again" className="text-xs text-amber-300">
            {dueAgain.map(l => `${label(l)}: ${money(Number(l.amount))}`).join(' · ')} will be due again.
          </p>
        )}
        {others === null && <p className="text-sm text-amber-300">Couldn’t check the fee period. Close this and try again.</p>}
        {problem && <p role="alert" data-testid="void-problem" className="text-sm text-red-400">{problem}</p>}
        <div className="flex gap-2">
          <button type="button" onClick={onClose} disabled={saving} className="flex-1 min-h-[44px] rounded-xl border border-gray-700 text-sm text-gray-300 disabled:opacity-50">Keep it</button>
          <button type="button" onClick={save} disabled={saving || !others} data-testid="void-save"
            className="flex-1 min-h-[44px] rounded-xl bg-red-600 hover:bg-red-700 text-sm font-semibold text-white disabled:opacity-50">{saving ? 'Voiding…' : 'Void receipt'}</button>
        </div>
      </div>
    </div>
  )
}
