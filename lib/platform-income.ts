// CoachBoard income per month for the super admin's Money tab (7 Dec 2026, ROADMAP #119). No SQL: built only on
// subscription_payments (lib/subscription-payments.ts). Decisions (Anand, 7 Dec): spread BY MONTHS, not GST registered,
// currencies kept separate (never added together), Earned is the default view. Expenses come later.
// Check: scripts/check-platform-income.ts
//
// Earned (spread): a payment covering whole months (1 Jan–31 Mar, 6 Dec–5 Mar) is split equally over its billing
// months, and each billing month counts in the calendar month it STARTS in: ₹3,000 for 6 Dec–5 Mar = Dec / Jan / Feb
// ₹1,000 each. A period that isn't whole months (a 15-day extension) is split by the days in each calendar month.
// Rounded to whole units; the last month takes the rounding difference, so the parts always add up to the payment.
// Cash in: the whole payment in the month it was paid (paid_on).

import { type Currency, normalizeCurrency, CURRENCIES } from './currency'
import { type SubscriptionPayment, addMonths, addDays, periodEndFor, paidUntil } from './subscription-payments'
import { parseDate } from './locale'

export type MoneyByCurrency = Partial<Record<Currency, number>>
export type Slice = { month: string; amount: number }   // month = 'YYYY-MM'

export const monthOf = (dateIso: string) => dateIso.slice(0, 7)

// Whole billing months in the period (null = not whole months)
export function wholeMonths(start: string, end: string): number | null {
  for (let n = 1; n <= 120; n++) {
    const e = periodEndFor(start, n)
    if (e === end) return n
    if (e > end) return null
  }
  return null
}

const daysIn = (from: string, to: string) =>
  Math.round((parseDate(to).getTime() - parseDate(from).getTime()) / 86400000) + 1

// Parts that add up to the total exactly: equal-ish whole units, the last part takes the difference
function split(total: number, weights: number[]): number[] {
  const sum = weights.reduce((a, b) => a + b, 0)
  if (!sum) return weights.map(() => 0)
  const parts = weights.map(w => Math.round((total * w) / sum))
  parts[parts.length - 1] = Math.round((total - parts.slice(0, -1).reduce((a, b) => a + b, 0)) * 100) / 100
  return parts
}

// One payment spread over calendar months
export function monthSlices(p: Pick<SubscriptionPayment, 'amount' | 'period_start' | 'period_end'>): Slice[] {
  const amount = Number(p.amount) || 0
  const start = p.period_start, end = p.period_end
  if (!start || !end || end < start || !amount) return []
  const n = wholeMonths(start, end)
  if (n) {
    // billing month i starts on start + i months; it counts in that calendar month
    const months = Array.from({ length: n }, (_, i) => monthOf(addMonths(start, i)))
    const parts = split(amount, months.map(() => 1))
    const out = new Map<string, number>()
    months.forEach((m, i) => out.set(m, (out.get(m) || 0) + parts[i]))
    return [...out].map(([month, amt]) => ({ month, amount: amt }))
  }
  // not whole months: by days per calendar month
  const months: { month: string; days: number }[] = []
  let from = start
  while (from <= end) {
    const monthEnd = addDays(addMonths(`${monthOf(from)}-01`, 1), -1)
    const to = monthEnd < end ? monthEnd : end
    months.push({ month: monthOf(from), days: daysIn(from, to) })
    from = addDays(to, 1)
  }
  const parts = split(amount, months.map(m => m.days))
  return months.map((m, i) => ({ month: m.month, amount: parts[i] }))
}

const live = (rows: SubscriptionPayment[]) => rows.filter(p => !p.voided_at)

const add = (into: MoneyByCurrency, currency: string, amount: number) => {
  const c = normalizeCurrency(currency)
  into[c] = Math.round(((into[c] || 0) + amount) * 100) / 100
}

// Earned per month (spread), per currency
export function earnedByMonth(rows: SubscriptionPayment[]): Map<string, MoneyByCurrency> {
  const out = new Map<string, MoneyByCurrency>()
  for (const p of live(rows)) for (const s of monthSlices(p)) {
    if (!out.has(s.month)) out.set(s.month, {})
    add(out.get(s.month)!, p.currency, s.amount)
  }
  return out
}

// Cash in per month (date paid), per currency
export function cashByMonth(rows: SubscriptionPayment[]): Map<string, MoneyByCurrency> {
  const out = new Map<string, MoneyByCurrency>()
  for (const p of live(rows)) {
    const m = monthOf(p.paid_on)
    if (!out.has(m)) out.set(m, {})
    add(out.get(m)!, p.currency, Number(p.amount) || 0)
  }
  return out
}

// One gym's earned / cash in a month (for the month's per-gym breakdown)
export function byCompanyForMonth(rows: SubscriptionPayment[], month: string) {
  const out = new Map<string, { earned: MoneyByCurrency; cash: MoneyByCurrency }>()
  const get = (id: string) => {
    if (!out.has(id)) out.set(id, { earned: {}, cash: {} })
    return out.get(id)!
  }
  for (const p of live(rows)) {
    for (const s of monthSlices(p)) if (s.month === month) add(get(p.company_id).earned, p.currency, s.amount)
    if (monthOf(p.paid_on) === month) add(get(p.company_id).cash, p.currency, Number(p.amount) || 0)
  }
  return out
}

// Paid in advance: the spread parts of months after this one (cash already received, not earned yet)
export function paidInAdvance(rows: SubscriptionPayment[], today: string): MoneyByCurrency {
  const now = monthOf(today)
  const out: MoneyByCurrency = {}
  for (const p of live(rows)) for (const s of monthSlices(p)) if (s.month > now) add(out, p.currency, s.amount)
  return out
}

// The last n months, oldest first, ending with today's month
export function lastMonths(today: string, n: number): string[] {
  const first = `${monthOf(today)}-01`
  return Array.from({ length: n }, (_, i) => monthOf(addMonths(first, i - (n - 1))))
}

// Money text: "₹48,000 · AED 3,200"; nothing = the fallback (e.g. "—")
export function moneyEntries(m: MoneyByCurrency | undefined): { currency: Currency; amount: number }[] {
  if (!m) return []
  return CURRENCIES.map(c => c.code).filter(c => m[c]).map(c => ({ currency: c, amount: m[c]! }))
}

export type GymStatus = {
  companyId: string
  paidUntil: string | null
  last: SubscriptionPayment | null      // latest period
  kind: 'due' | 'lapsed' | 'covered' | 'none'
  days: number                          // due: days left incl. today; lapsed: days since the period ended
}

// Per gym: renewal due within `dueDays`, lapsed (period ended), covered, or no payment recorded
export function gymStatuses(rows: SubscriptionPayment[], companyIds: string[], today: string, dueDays = 30): GymStatus[] {
  return companyIds.map(id => {
    const mine = live(rows).filter(p => p.company_id === id)
    const until = paidUntil(mine)
    const last = mine.slice().sort((a, b) => b.period_end.localeCompare(a.period_end) || b.paid_on.localeCompare(a.paid_on))[0] || null
    if (!until) return { companyId: id, paidUntil: null, last: null, kind: 'none', days: 0 }
    if (until < today) return { companyId: id, paidUntil: until, last, kind: 'lapsed', days: daysIn(until, today) - 1 }
    const left = daysIn(today, until)
    return { companyId: id, paidUntil: until, last, kind: left <= dueDays ? 'due' : 'covered', days: left }
  })
}

// Monthly run-rate: per gym, its latest payment covering today ÷ its months (a 15-day period counts days / 30)
export function runRate(rows: SubscriptionPayment[], today: string): MoneyByCurrency {
  const out: MoneyByCurrency = {}
  const byGym = new Map<string, SubscriptionPayment>()
  for (const p of live(rows)) {
    if (p.period_start > today || p.period_end < today) continue
    const cur = byGym.get(p.company_id)
    if (!cur || p.period_start > cur.period_start) byGym.set(p.company_id, p)
  }
  for (const p of byGym.values()) {
    const n = wholeMonths(p.period_start, p.period_end) ?? daysIn(p.period_start, p.period_end) / 30
    add(out, p.currency, Math.round((Number(p.amount) || 0) / n))
  }
  return out
}
