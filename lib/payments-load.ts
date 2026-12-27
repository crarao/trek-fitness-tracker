// Payments v1 (#139): reads and the one way to save a payment. Rules: lib/payments.ts.

import type { SupabaseClient } from '@supabase/supabase-js'
import { type PayLine, type RawPayLine, isRefusal, payLines } from './payments'

const PAGE = 1000

// Every payment of a company (or one person) on receipts that aren't void, archived people included.
// null = could not be read: show no totals and no balances rather than wrong ones.
export async function loadPayLines(db: SupabaseClient, by: { companyId: string } | { profileId: string }): Promise<PayLine[] | null> {
  const rows: RawPayLine[] = []
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await db.from('fee_payments')
      .select('id, receipt_id, membership_id, profile_id, amount, fee_receipts!inner(issued_on, currency, voided_at), memberships(plan_type)')
      .eq('profileId' in by ? 'profile_id' : 'company_id', 'profileId' in by ? by.profileId : by.companyId)
      .is('fee_receipts.voided_at', null).order('id').range(from, from + PAGE - 1)
    if (error) { console.error('Payments read error:', error); return null }
    rows.push(...((data || []) as unknown as RawPayLine[]))
    if (!data || data.length < PAGE) return payLines(rows)
  }
}

export type SavedPayment = { ok: boolean; repeated: boolean; receipt_id: string | null; receipt_no: string | null; share_token: string | null; membership_ids: string[] }
export type SaveResult =
  | { status: 'saved'; saved: SavedPayment }
  | { status: 'refused'; message: string }     // nothing saved
  | { status: 'unknown' }                      // no answer: may be saved. Send exactly the same payload again

// Every fee write goes through here. No answer = tried once more; the same request_id never saves twice.
export async function recordPayment(db: SupabaseClient, payload: Record<string, unknown>): Promise<SaveResult> {
  for (let attempt = 0; attempt < 2; attempt++) {
    const { data, error } = await db.rpc('record_payment', { payload })
    if (!error && data) return { status: 'saved', saved: data as SavedPayment }
    if (error && isRefusal(error)) return { status: 'refused', message: error.message }
    console.warn('record_payment: no answer', error)
  }
  return { status: 'unknown' }
}

// The receipt a reference is already on, or null. A failed check never blocks the save.
export async function usedReference(db: SupabaseClient, ref: string): Promise<{ receipt_no: string; issued_on: string } | null> {
  if (!ref.trim()) return null
  const { data, error } = await db.rpc('check_payment_ref', { p_ref: ref })
  if (error) { console.warn('Reference check failed:', error); return null }
  return (data as { receipt_no: string; issued_on: string }[] | null)?.[0] ?? null
}

export function newRequestId(): string {
  if (typeof crypto.randomUUID === 'function') return crypto.randomUUID()
  // Older phones: a version 4 uuid by hand
  const b = crypto.getRandomValues(new Uint8Array(16))
  b[6] = (b[6] & 0x0f) | 0x40
  b[8] = (b[8] & 0x3f) | 0x80
  const h = Array.from(b, x => x.toString(16).padStart(2, '0')).join('')
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`
}
