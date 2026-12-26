// Payment history of one person and voiding a receipt (Payments v1 PR 4, #139). Pure rules first (check:
// scripts/check-payments.ts), then the reads and rpc('void_receipt'). A receipt is never edited or deleted: void it,
// then enter the payment again. Voided money leaves every total (lib/payments.ts counts valid receipts only).

import type { SupabaseClient } from '@supabase/supabase-js'
import { type Country } from './locale'
import { isRefusal, periodLabel } from './payments'

export type HistoryLine = {
  membership_id: string
  profile_id: string
  amount: number
  profiles: { full_name: string | null } | null
  // null: this login may not read fee periods (a manager without money)
  memberships: { plan_type: string | null; start_date: string; end_date: string; request_id: string | null; cancelled_at: string | null } | null
}
export type HistoryReceipt = {
  id: string
  receipt_no: string | null
  issued_on: string
  mode: string
  mode_ref: string | null
  total: number
  currency: string | null
  legacy: boolean             // from before receipts: no number, no link, dated its period's start
  share_token: string | null
  request_id: string | null
  voided_at: string | null
  void_reason: string | null
  created_at: string
  lines: HistoryLine[]
}

// Newest first. Two on the same day: the one entered last first
export const sortHistory = (rows: HistoryReceipt[]) =>
  [...rows].sort((a, b) => b.issued_on.localeCompare(a.issued_on) || b.created_at.localeCompare(a.created_at))

// A person's part of a receipt (brothers / sisters can share one)
export const amountFor = (r: HistoryReceipt, profileId: string) =>
  r.lines.filter(l => l.profile_id === profileId).reduce((sum, l) => sum + Math.round(Number(l.amount) * 100), 0) / 100

export const linePeriod = (l: HistoryLine, country: Country | null) =>
  l.memberships ? periodLabel(l.memberships.start_date, l.memberships.end_date, country) : ''

// What "also cancel the period" would cancel, the same rule as void_receipt(): periods this receipt created, with no
// other valid payment. `otherPaid` = the periods another valid receipt paid on.
export function cancellableLines(r: HistoryReceipt, otherPaid: Set<string>): HistoryLine[] {
  return r.lines.filter(l => l.memberships && !l.memberships.cancelled_at && !otherPaid.has(l.membership_id)
    && (r.legacy || (!!r.request_id && l.memberships.request_id === r.request_id)))
}

export const REASON_MAX = 200

// null = could not be read
export async function loadHistory(db: SupabaseClient, profileId: string): Promise<HistoryReceipt[] | null> {
  // `mine` only picks the receipts with a line for this person; `lines` = everyone on them
  const { data, error } = await db.from('fee_receipts')
    .select('id, receipt_no, issued_on, mode, mode_ref, total, currency, legacy, share_token, request_id, voided_at, void_reason, created_at, '
      + 'mine:fee_payments!inner(profile_id), '
      + 'lines:fee_payments(membership_id, profile_id, amount, profiles(full_name), memberships(plan_type, start_date, end_date, request_id, cancelled_at))')
    .eq('mine.profile_id', profileId).order('issued_on', { ascending: false }).limit(500)
  if (error) { console.warn('Payment history read error:', error); return null }
  return sortHistory((data || []) as unknown as HistoryReceipt[])
}

// Which of a receipt's periods also have another valid payment. null = could not be read
export async function otherPayments(db: SupabaseClient, r: HistoryReceipt): Promise<Set<string> | null> {
  const { data, error } = await db.from('fee_payments').select('membership_id, fee_receipts!inner(voided_at)')
    .in('membership_id', r.lines.map(l => l.membership_id)).neq('receipt_id', r.id).is('fee_receipts.voided_at', null)
  if (error) { console.warn('Payment read error:', error); return null }
  return new Set((data || []).map(d => d.membership_id as string))
}

// '' = done. Safe to send twice: a receipt that is already void stays as it is.
export async function voidReceipt(db: SupabaseClient, receiptId: string, reason: string, cancelPeriod: boolean): Promise<string> {
  const { data, error } = await db.rpc('void_receipt', { p_receipt_id: receiptId, p_reason: reason.trim(), p_cancel_period: cancelPeriod })
  if (!error && data) return ''
  return isRefusal(error) ? error!.message : 'No answer from the server. Check your connection and tap Void receipt again.'
}
