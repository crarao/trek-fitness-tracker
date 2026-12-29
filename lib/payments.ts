// Payments v1 (#139): what is due, what was received, and what the Paid sheet sends to rpc('record_payment').
// Shared by every company type. Pure helpers, no Supabase calls (check: scripts/check-payments.ts); the reads and the
// save are in lib/payments-load.ts. SQL: supabase/migrations/20261222120000_payments_v1.sql.
//
//   memberships.amount_paid = the PRICE of a fee period (not what was paid)
//   money received          = fee_payments lines on receipts that aren't void, dated fee_receipts.issued_on
//   balance of a period     = price − received for it
// The home page and the monthly report both add up money received with receivedIn(), so they can't differ.
// Amounts are added in paise / cents (whole numbers); currencies are never added together.

import { type Country, formatDate } from './locale'
import { type Currency, groupByCurrency } from './currency'

export type PayMode = 'upi' | 'cash' | 'card' | 'bank' | 'other'
export const PAY_MODES: { value: PayMode; label: string }[] = [
  { value: 'upi', label: 'UPI' }, { value: 'cash', label: 'Cash' }, { value: 'card', label: 'Card' },
  { value: 'bank', label: 'Bank' }, { value: 'other', label: 'Other' },
]

// UPI is India only
export const payModes = (country: Country | null) => ((country ?? 'IN') === 'IN' ? PAY_MODES : PAY_MODES.filter(m => m.value !== 'upi'))

// India: UPI. Elsewhere the mode picked last time on this phone, else none (it must be picked)
export function defaultMode(country: Country | null, last: string | null | undefined): PayMode | '' {
  if ((country ?? 'IN') === 'IN') return 'upi'
  return payModes(country).find(m => m.value === last)?.value ?? ''
}

// ── Amounts ────────────────────────────────────────────────────────────────────────────────────────────────

export const toMinor = (v: number | string | null | undefined) => Math.round((Number(v) || 0) * 100)
// What the database accepts (payment_amount): 0 or more, at most 2 decimals. '' counts as 0.
const AMOUNT = /^[0-9]{1,8}(\.[0-9]{1,2})?$/
export function parseAmount(raw: string): number | null {
  const t = raw.trim()
  if (!t) return 0
  return AMOUNT.test(t) ? toMinor(t) : null
}
const amountText = (minor: number) => (minor % 100 ? (minor / 100).toFixed(2) : String(minor / 100))

// ── Received ───────────────────────────────────────────────────────────────────────────────────────────────

export type PayLine = {
  id: string
  receipt_id: string
  membership_id: string
  profile_id: string
  amount: number
  currency: string | null
  issued_on: string           // the day it was paid ("Paid on"); a fee from before receipts: its start date
  plan_type: string | null
}

type RawReceipt = { issued_on: string; currency: string | null; voided_at: string | null }
export type RawPayLine = {
  id: string; receipt_id: string; membership_id: string; profile_id: string; amount: number | string
  fee_receipts: RawReceipt | RawReceipt[] | null
  memberships: { plan_type: string | null } | { plan_type: string | null }[] | null
}
const one = <T,>(v: T | T[] | null): T | null => (Array.isArray(v) ? v[0] ?? null : v)

// Rows as read → lines. Void receipts never count (the read leaves them out too)
export function payLines(rows: RawPayLine[]): PayLine[] {
  return rows.flatMap(r => {
    const receipt = one(r.fee_receipts)
    if (!receipt || receipt.voided_at) return []
    return [{
      id: r.id, receipt_id: r.receipt_id, membership_id: r.membership_id, profile_id: r.profile_id, amount: Number(r.amount) || 0,
      currency: receipt.currency, issued_on: receipt.issued_on.slice(0, 10), plan_type: one(r.memberships)?.plan_type ?? null,
    }]
  })
}

export type Received = {
  lines: PayLine[]
  byCurrency: { currency: Currency; amount: number }[]
  payments: number            // receipts: two siblings on one receipt are one payment
}

export function sumLines(lines: PayLine[], base: string | null): { currency: Currency; amount: number }[] {
  return groupByCurrency(lines, l => toMinor(l.amount), l => l.currency, base).map(g => ({ ...g, amount: g.amount / 100 }))
}

// Money received from..to (both days included). People archived later are included.
export function receivedIn(lines: PayLine[], from: string, to: string, base: string | null): Received {
  const inRange = lines.filter(l => l.issued_on >= from && l.issued_on <= to)
  return { lines: inRange, byCurrency: sumLines(inRange, base), payments: new Set(inRange.map(l => l.receipt_id)).size }
}

// First and last day of the month `back` months before today's month
export function monthSpan(today: string, back = 0): { from: string; to: string } {
  const [y, m] = today.split('-').map(Number)
  const day = (offset: number, d: number) => new Date(Date.UTC(y, m - 1 - back + offset, d)).toISOString().slice(0, 10)
  return { from: day(0, 1), to: day(1, 0) }
}

// ── Balances ───────────────────────────────────────────────────────────────────────────────────────────────

export type FeePeriod = {
  id: string
  plan_type?: string
  amount_paid: number          // the price; null when this login may not see amounts (a manager without money)
  start_date: string
  end_date: string
  currency?: string | null
  cancelled_at?: string | null
}
export type Balance<M extends FeePeriod = FeePeriod> = { period: M; price: number; paid: number; due: number }

// Received per period, in paise
export function paidByPeriod(lines: PayLine[]): Map<string, number> {
  const out = new Map<string, number>()
  for (const l of lines) out.set(l.membership_id, (out.get(l.membership_id) || 0) + toMinor(l.amount))
  return out
}

// A person's periods that still have something to pay, oldest first. paid null = payments not loaded: nothing is claimed
export function balancesOf<M extends FeePeriod>(periods: M[], paid: Map<string, number> | null): Balance<M>[] {
  if (!paid) return []
  return periods.flatMap(m => {
    if (m.cancelled_at || m.amount_paid == null) return []
    const price = toMinor(m.amount_paid), got = paid.get(m.id) || 0
    return price > got ? [{ period: m, price: price / 100, paid: got / 100, due: (price - got) / 100 }] : []
  }).sort((a, b) => a.period.start_date.localeCompare(b.period.start_date))
}

// "Jan–Mar", "Jan", "Dec 2026–Feb 2027". The end date is the day the next fee starts, so the last day is the one before
export function periodLabel(start: string, end: string, country: Country | null): string {
  const from = start.slice(0, 10)
  const [y, m, d] = end.slice(0, 10).split('-').map(Number)
  const before = new Date(Date.UTC(y, m - 1, d - 1)).toISOString().slice(0, 10)
  const last = before > from ? before : from
  const style = from.slice(0, 4) === last.slice(0, 4) ? 'month' : 'monthYear'
  const a = formatDate(from, country, style), b = formatDate(last, country, style)
  return a === b ? a : `${a}–${b}`
}

// ── What the Paid sheet and Add Student save ───────────────────────────────────────────────────────────────

export type PayDraftLine =
  | { profile_id: string; plan_type: string; start_date: string; end_date: string; price: string; paying: string }
  | { membership_id: string; due: number; paying: string }
export type PayDraft = { lines: PayDraftLine[]; currency: string | null; paidOn: string; mode: PayMode | ''; ref: string }

export function payingTotal(lines: PayDraftLine[]): number {
  return lines.reduce((sum, l) => sum + (parseAmount(l.paying) ?? 0), 0) / 100
}

// '' = fine to save. The database checks everything again.
export function paymentProblem(d: PayDraft, today: string): string {
  if (!d.lines.length) return 'Pick who this payment is for'
  for (const l of d.lines) {
    const paying = parseAmount(l.paying)
    const max = 'membership_id' in l ? toMinor(l.due) : parseAmount(l.price)
    if (paying === null || max === null) return 'Enter a valid amount'
    if (paying > max) return 'Paying now is more than what is due'
    if ('membership_id' in l) { if (!paying) return 'Enter the amount paid now' }
    else {
      if (!l.price.trim()) return 'Enter the amount (0 if there is no fee)'
      if (!l.start_date || !l.end_date) return 'Pick the start date'
      if (l.end_date < l.start_date) return 'The end date is before the start date'
    }
  }
  if (payingTotal(d.lines) > 0) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(d.paidOn)) return 'Pick the day it was paid'
    if (d.paidOn > today) return 'Paid on can’t be in the future'
    if (!d.mode) return 'Pick how it was paid'
    if (d.mode !== 'cash' && d.ref.replace(/\s/g, '').length > 60) return 'The reference is too long'
  }
  return ''
}

export function paymentPayload(requestId: string, d: PayDraft): Record<string, unknown> {
  const amount = (raw: string) => amountText(parseAmount(raw) ?? 0)
  const paid = payingTotal(d.lines) > 0
  const ref = d.mode === 'cash' ? '' : d.ref.trim()
  return {
    request_id: requestId,
    ...(paid ? { paid_on: d.paidOn, mode: d.mode, ...(ref ? { mode_ref: ref } : {}) } : {}),
    lines: d.lines.map(l => 'membership_id' in l
      ? { membership_id: l.membership_id, paying: amount(l.paying) }
      : { profile_id: l.profile_id, plan_type: l.plan_type, start_date: l.start_date, end_date: l.end_date,
          price: amount(l.price), paying: amount(l.paying), ...(d.currency ? { currency: d.currency } : {}) }),
  }
}

// An error with a database code = refused, nothing saved. Without one (no connection, a gateway error) the payment may
// have been saved: only a retry with the same request_id tells.
export function isRefusal(error: { code?: string | null } | null): boolean {
  return /^([0-9A-Z]{5}|PGRST\d+)$/.test(error?.code || '')
}
