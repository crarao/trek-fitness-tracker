// CoachBoard subscription payments (6 Dec 2026, db/2026-12-06-subscription-payments.md).
// What a gym / dojo / individual coach has paid CoachBoard, and for which period. Super admin records them
// (Super Admin → Companies → Edit → Payments, app/subscription-payments-editor.tsx); the gym's owner and partners
// see them read-only on /company/billing. A mistake is voided (voided_at), never deleted (CLAUDE.md Rule #1).
// Check: scripts/check-subscription-payments.ts

import { parseDate } from './locale'

export type SubscriptionPayment = {
  id: string
  company_id: string
  amount: number
  currency: string
  paid_on: string        // date the money came in
  period_start: string   // first day the payment covers
  period_end: string     // last day it covers (inclusive)
  method: string | null  // PAYMENT_METHODS value
  reference: string | null
  note: string | null    // shown to the gym too
  created_at: string
  voided_at: string | null
}

// '*' so new columns are picked up without breaking older builds
export const SUBSCRIPTION_PAYMENT_COLUMNS = '*'

export const PAYMENT_METHODS: { value: string; label: string }[] = [
  { value: 'upi', label: 'UPI' },
  { value: 'bank', label: 'Bank transfer' },
  { value: 'cash', label: 'Cash' },
  { value: 'card', label: 'Card' },
  { value: 'cheque', label: 'Cheque' },
  { value: 'other', label: 'Other' },
]

export const methodLabel = (v: string | null | undefined) =>
  PAYMENT_METHODS.find(m => m.value === v)?.label || ''

// Duration chips on the form: fill the period end from the start
export const DURATION_MONTHS = [1, 3, 6, 12] as const

const iso = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`

export function addDays(dateIso: string, days: number): string {
  const d = parseDate(dateIso)
  d.setDate(d.getDate() + days)
  return iso(d)
}

// Same day N months later; a day the month doesn't have becomes its last day (31 Jan + 1 month = 28 / 29 Feb)
export function addMonths(dateIso: string, months: number): string {
  const [y, m, day] = dateIso.split('-').map(Number)
  const total = m - 1 + months
  const year = y + Math.floor(total / 12)
  const month = ((total % 12) + 12) % 12
  const last = new Date(year, month + 1, 0).getDate()
  return iso(new Date(year, month, Math.min(day, last)))
}

// Last day covered by N months from the start: 1 Jan + 3 months → 31 Mar
export const periodEndFor = (start: string, months: number) => addDays(addMonths(start, months), -1)

const daysBetween = (from: string, to: string) =>
  Math.round((parseDate(to).getTime() - parseDate(from).getTime()) / 86400000)

// "1 month", "3 months", "1 year", "2 years", else "45 days"
export function durationText(start: string, end: string): string {
  if (!start || !end || end < start) return ''
  for (let n = 1; n <= 60; n++) {
    const e = periodEndFor(start, n)
    if (e === end) {
      if (n % 12 === 0) return n === 12 ? '1 year' : `${n / 12} years`
      return n === 1 ? '1 month' : `${n} months`
    }
    if (e > end) break
  }
  const days = daysBetween(start, end) + 1
  return days === 1 ? '1 day' : `${days} days`
}

// Which month chip matches the period (null = custom dates)
export function durationMonths(start: string, end: string): number | null {
  return DURATION_MONTHS.find(n => start && periodEndFor(start, n) === end) ?? null
}

// Not voided, newest period first
export function visiblePayments(rows: SubscriptionPayment[]): SubscriptionPayment[] {
  return rows.filter(p => !p.voided_at).sort((a, b) =>
    b.period_start.localeCompare(a.period_start) || b.paid_on.localeCompare(a.paid_on) || b.created_at.localeCompare(a.created_at))
}

// Last day covered by any payment (null = none)
export function paidUntil(rows: SubscriptionPayment[]): string | null {
  let end: string | null = null
  for (const p of rows) if (!p.voided_at && (!end || p.period_end > end)) end = p.period_end
  return end
}

// Where the next payment's period starts: the day after the last covered day, else today
export function nextPeriodStart(rows: SubscriptionPayment[], today: string): string {
  const end = paidUntil(rows)
  return end && end >= today ? addDays(end, 1) : today
}

export type PaymentDraft = {
  amount: string; currency: string; paid_on: string; period_start: string; period_end: string
  method: string; reference: string; note: string
}

export const tidy = (s: string) => s.replace(/\s+/g, ' ').trim()

// '' = fine
export function paymentProblem(d: PaymentDraft): string {
  const amount = Number(d.amount)
  if (!d.amount.trim() || !Number.isFinite(amount) || amount <= 0) return 'Enter the amount paid.'
  if (amount > 100000000) return 'That amount looks too big.'
  if (!d.paid_on) return 'Pick the date it was paid.'
  if (!d.period_start || !d.period_end) return 'Pick the period this payment covers.'
  if (d.period_end < d.period_start) return 'The period ends before it starts.'
  if (tidy(d.reference).length > 80) return 'Keep the reference under 80 characters.'
  if (tidy(d.note).length > 300) return 'Keep the note under 300 characters.'
  return ''
}

// Row to insert / update from the form (company_id added by the caller)
export function paymentFields(d: PaymentDraft) {
  return {
    amount: Math.round(Number(d.amount) * 100) / 100,
    currency: d.currency,
    paid_on: d.paid_on,
    period_start: d.period_start,
    period_end: d.period_end,
    method: d.method || null,
    reference: tidy(d.reference) || null,
    note: tidy(d.note) || null,
  }
}

export function draftFrom(p: SubscriptionPayment): PaymentDraft {
  return {
    amount: String(p.amount), currency: p.currency, paid_on: p.paid_on, period_start: p.period_start,
    period_end: p.period_end, method: p.method || '', reference: p.reference || '', note: p.note || '',
  }
}

// Home page banner (owner / partner dashboard, gyms, dojos, solo coaches): warn from PAYMENT_WARN_DAYS before the
// paid period ends; 'ended' once it has. daysLeft counts today (1 = today is the last paid day).
export const PAYMENT_WARN_DAYS = 7

export type PaymentBanner = { kind: 'due'; daysLeft: number } | { kind: 'ended' } | null

export function paymentBanner(paidUntilDate: string | null, today: string): PaymentBanner {
  if (!paidUntilDate) return null
  if (paidUntilDate < today) return { kind: 'ended' }
  const daysLeft = Math.round((parseDate(paidUntilDate).getTime() - parseDate(today).getTime()) / 86400000) + 1
  return daysLeft <= PAYMENT_WARN_DAYS ? { kind: 'due', daysLeft } : null
}
