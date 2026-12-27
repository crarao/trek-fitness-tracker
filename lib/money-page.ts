// The Money page (Payments v1 PR 5, #139): every payment of a month or a date range, split by how it was paid, with
// search and a CSV for the bank statement. Pure rules first (check: scripts/check-money-page.ts), then the read.
// Received is added up by receivedIn() (lib/payments.ts) and Still due by stillDue() (lib/gym-report.ts), the same as
// the home page and the monthly report, so the numbers can't differ. Void payments are never listed.

import type { SupabaseClient } from '@supabase/supabase-js'
import type { Country } from './locale'
import { type PayLine, type Received, receivedIn, sumLines } from './payments'
import { type HistoryReceipt, linePeriod, sortHistory } from './payment-history'
import { modeLabel } from './receipts'

export type Range = { from: string; to: string }

// '' = fine
export function rangeProblem(r: Range): string {
  const day = /^\d{4}-\d{2}-\d{2}$/
  if (!day.test(r.from) || !day.test(r.to)) return 'Pick both dates'
  return r.to < r.from ? 'The end date is before the start date' : ''
}

const linesOf = (rows: HistoryReceipt[]): PayLine[] => rows.filter(r => !r.voided_at).flatMap(r => r.lines.map((l, i) => ({
  id: `${r.id}:${i}`, receipt_id: r.id, membership_id: l.membership_id, profile_id: l.profile_id, amount: Number(l.amount) || 0,
  currency: r.currency, issued_on: r.issued_on.slice(0, 10), plan_type: l.memberships?.plan_type ?? null,
})))

export type ModeTotal = { mode: string; label: string; count: number; byCurrency: Received['byCurrency'] }
const MODE_ORDER = ['upi', 'cash', 'card', 'bank', 'cheque', 'other', 'not_recorded']

export function receivedSummary(rows: HistoryReceipt[], range: Range, base: string | null): Received & { byMode: ModeTotal[] } {
  const total = receivedIn(linesOf(rows), range.from, range.to, base)
  const mode = new Map(rows.map(r => [r.id, r.mode]))
  return {
    ...total,
    byMode: MODE_ORDER.flatMap(m => {
      const lines = total.lines.filter(l => mode.get(l.receipt_id) === m)
      return lines.length ? [{ mode: m, label: modeLabel(m), count: new Set(lines.map(l => l.receipt_id)).size, byCurrency: sumLines(lines, base) }] : []
    }),
  }
}

// ── The list ───────────────────────────────────────────────────────────────────────────────────────────────

// Everyone on the receipt, each once: brothers and sisters can share one
export function peopleOf(r: HistoryReceipt): { id: string; name: string }[] {
  return [...new Map(r.lines.map(l => [l.profile_id, l.profiles?.full_name || 'Unknown'])).entries()].map(([id, name]) => ({ id, name }))
}
// "Jan–Mar"; two people with different periods: "Jan–Mar, Jan"
export const periodsOf = (r: HistoryReceipt, country: Country | null) =>
  [...new Set(r.lines.map(l => linePeriod(l, country)).filter(Boolean))].join(', ')

// Cash never has a reference, and payments from before receipts never recorded one
export const noReference = (r: HistoryReceipt) => !r.legacy && r.mode !== 'cash' && !r.mode_ref

const squeeze = (s: string) => s.replace(/\s/g, '').toUpperCase()
// Name, reference (saved in capitals without spaces) or receipt number
export function searchPayments(rows: HistoryReceipt[], query: string, onlyNoReference: boolean): HistoryReceipt[] {
  const q = query.trim().toLowerCase().replace(/\s+/g, ' ')
  const code = squeeze(query)
  return rows.filter(r => (!onlyNoReference || noReference(r))
    && (!q || peopleOf(r).some(p => p.name.toLowerCase().includes(q)) || squeeze(r.mode_ref || '').includes(code) || squeeze(r.receipt_no || '').includes(code)))
}

// ── CSV ────────────────────────────────────────────────────────────────────────────────────────────────────

// A text cell starting with = + - @ would be run as a formula by a spreadsheet: an apostrophe keeps it text
export const csvText = (s: string) => (/^\s*[=+\-@]/.test(s) ? `'${s}` : s)

export function moneyCsvRows(rows: HistoryReceipt[], country: Country | null, base: string): (string | number)[][] {
  return [
    ['Date', 'Name', 'Period', 'Amount', 'Currency', 'Paid by', 'Reference', 'Receipt no.'],
    ...rows.map(r => [
      r.issued_on.slice(0, 10), csvText(peopleOf(r).map(p => p.name).join(', ')), csvText(periodsOf(r, country)), Number(r.total) || 0,
      r.currency || base, modeLabel(r.mode), csvText(r.mode_ref || ''), csvText(r.receipt_no || (r.legacy ? 'Before receipts' : '')),
    ]),
  ]
}

// ── Read ───────────────────────────────────────────────────────────────────────────────────────────────────

const PAGE = 1000
// Every valid payment of the range, newest first. null = could not be read: show no total rather than a wrong one
export async function loadPayments(db: SupabaseClient, companyId: string, range: Range): Promise<HistoryReceipt[] | null> {
  const rows: HistoryReceipt[] = []
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await db.from('fee_receipts')
      .select('id, receipt_no, issued_on, mode, mode_ref, total, currency, legacy, share_token, request_id, voided_at, void_reason, created_at, '
        + 'lines:fee_payments(membership_id, profile_id, amount, profiles(full_name), memberships(plan_type, start_date, end_date, request_id, cancelled_at))')
      .eq('company_id', companyId).is('voided_at', null).gte('issued_on', range.from).lte('issued_on', range.to)
      .order('id').range(from, from + PAGE - 1)
    if (error) { console.error('Payments read error:', error); return null }
    rows.push(...((data || []) as unknown as HistoryReceipt[]))
    if (!data || data.length < PAGE) return sortHistory(rows)
  }
}
