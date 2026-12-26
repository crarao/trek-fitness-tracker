// Server-only read of one receipt by the random part of its public link (/r/<token>, no login; #139).
// Always with the server key. Returns only what the receipt prints: no phone numbers, ids or other payments.
import type { SupabaseClient } from '@supabase/supabase-js'
import { normalizeCountry } from './locale'
import { normalizeCurrency } from './currency'
import { type PeriodPayment, type ReceiptView, dueAfter, validToken } from './receipts'

type LineRow = {
  membership_id: string; amount: number | string
  profiles: { full_name: string | null } | null
  memberships: { plan_type: string | null; start_date: string; end_date: string; amount_paid: number | string | null; cancelled_at: string | null } | null
}
type OtherRow = { membership_id: string; amount: number | string; fee_receipts: { created_at: string; voided_at: string | null; legacy: boolean } }

// null = no such receipt. A failed read throws, so a real receipt never reads as "not found".
export async function receiptByToken(admin: SupabaseClient, token: string): Promise<ReceiptView | null> {
  if (!validToken(token)) return null
  const { data: r, error } = await admin.from('fee_receipts')
    .select('id, company_id, receipt_no, issued_on, payer_name, mode, mode_ref, total, currency, voided_at, created_at')
    .eq('share_token', token).maybeSingle()
  if (error) throw new Error(`Receipt read failed: ${error.message}`)
  if (!r?.receipt_no) return null

  const [company, lines] = await Promise.all([
    admin.from('companies').select('name, receipt_address, logo_url, logo_needs_dark_bg, country, currency, business_type').eq('id', r.company_id).single(),
    admin.from('fee_payments').select('membership_id, amount, profiles(full_name), memberships(plan_type, start_date, end_date, amount_paid, cancelled_at)')
      .eq('receipt_id', r.id).order('created_at').order('id'),
  ])
  if (company.error || lines.error) throw new Error(`Receipt read failed: ${(company.error || lines.error)!.message}`)
  const rows = lines.data as unknown as LineRow[]
  const others = await admin.from('fee_payments').select('membership_id, amount, fee_receipts!inner(created_at, voided_at, legacy)')
    .in('membership_id', rows.map(l => l.membership_id))
  if (others.error) throw new Error(`Receipt read failed: ${others.error.message}`)
  const payments: PeriodPayment[] = (others.data as unknown as OtherRow[]).map(p => ({ membership_id: p.membership_id, amount: p.amount, ...p.fee_receipts }))

  const co = company.data
  return {
    receipt_no: r.receipt_no,
    issued_on: r.issued_on,
    payer: r.payer_name || '',
    mode: r.mode,
    ref: r.mode_ref,
    total: Number(r.total),
    currency: normalizeCurrency(r.currency || co.currency),
    voided: !!r.voided_at,
    lines: rows.map(l => ({
      name: l.profiles?.full_name || '',
      plan: l.memberships?.plan_type || '',
      start: l.memberships?.start_date || r.issued_on,
      end: l.memberships?.end_date || r.issued_on,
      amount: Number(l.amount),
      due: r.voided_at || !l.memberships ? 0
        : dueAfter({ id: l.membership_id, price: l.memberships.amount_paid, cancelled_at: l.memberships.cancelled_at }, payments, r.created_at),
    })),
    company: {
      name: co.name || '', address: (co.receipt_address || '').trim(), logo_url: co.logo_url || null, logo_dark: !!co.logo_needs_dark_bg,
      country: normalizeCountry(co.country), business_type: co.business_type || null,
    },
  }
}
