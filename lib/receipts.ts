// Receipts (Payments v1, #139): what a receipt shows, its public link, the WhatsApp message and the number settings.
// Pure helpers, no Supabase calls (check: scripts/check-receipts.ts). Server read: lib/receipt-server.ts.
// A receipt never shows a phone number. Shared by every company type; only the words differ (memberWord).

import { type Country, formatDate, greet } from './locale'
import { formatMoneyExact } from './currency'
import { type GuardianFields, pickRecipient } from './guardian'
import { waDigits } from './phone'
import { toMinor } from './payments'

export type ReceiptLine = { name: string; plan: string; start: string; end: string; amount: number; due: number }
export type ReceiptView = {
  receipt_no: string
  issued_on: string
  payer: string
  mode: string
  ref: string | null
  total: number
  currency: string
  voided: boolean
  lines: ReceiptLine[]
  company: { name: string; address: string; logo_url: string | null; logo_dark: boolean; country: Country; business_type: string | null }
}

// The random part of a public link: 24 letters, digits, - or _ (record_payment)
export const validToken = (t: string | null | undefined): t is string => /^[A-Za-z0-9_-]{24}$/.test(t || '')
export const receiptPath = (token: string) => `/r/${token}`

const MODES: Record<string, string> = { upi: 'UPI', cash: 'Cash', card: 'Card', bank: 'Bank', cheque: 'Cheque', other: 'Other' }
export const modeLabel = (mode: string) => MODES[mode] ?? 'Not recorded'

// "1 Jan 2027 – 31 Mar 2027". The saved end date is the day the next fee starts, so the last day is the one before
export function receiptPeriodText(start: string, end: string, country: Country): string {
  const from = start.slice(0, 10)
  const [y, m, d] = end.slice(0, 10).split('-').map(Number)
  const before = new Date(Date.UTC(y, m - 1, d - 1)).toISOString().slice(0, 10)
  return `${formatDate(from, country, 'medium')} – ${formatDate(before > from ? before : from, country, 'medium')}`
}

// Still due on a period right after this receipt: its price minus every valid payment up to this one. A payment made
// later doesn't change an old receipt. Payments from before receipts always count.
export type PeriodPayment = { membership_id: string; amount: number | string; created_at: string; voided_at: string | null; legacy: boolean }
export function dueAfter(period: { id: string; price: number | string | null; cancelled_at: string | null }, payments: PeriodPayment[], createdAt: string): number {
  if (period.cancelled_at) return 0
  const paid = payments.filter(p => p.membership_id === period.id && !p.voided_at && (p.legacy || p.created_at <= createdAt))
    .reduce((sum, p) => sum + toMinor(p.amount), 0)
  return Math.max(0, toMinor(period.price) - paid) / 100
}

export const totalDue = (r: ReceiptView) => (r.voided ? 0 : r.lines.reduce((sum, l) => sum + toMinor(l.due), 0) / 100)
export const receiptFileName = (no: string) => `Receipt ${no.replace(/[^A-Za-z0-9-]+/g, '-')}.pdf`

// ── Send on WhatsApp ───────────────────────────────────────────────────────────────────────────────────────

export type ReceiptShare = {
  receipt_no: string
  share_token: string
  total: number
  currency: string
  lines: { name: string; period: string }[]   // period: "Jan–Mar"
  person: GuardianFields                      // whose parent (or who) it goes to
}

// "Aarav and Diya (Jan–Mar)"; different periods: "Aarav (Jan–Mar) and Diya (Jan)"
export function paidForText(lines: { name: string; period: string }[]): string {
  const join = (parts: string[]) => parts.length < 2 ? parts[0] ?? '' : `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}`
  const first = lines.map(l => ({ ...l, name: l.name.trim().split(/\s+/)[0] }))
  return first.every(l => l.period === first[0].period)
    ? `${join(first.map(l => l.name))} (${first[0]?.period ?? ''})`
    : join(first.map(l => `${l.name} (${l.period})`))
}

// To the parent when their phone is valid, else the person. No WhatsApp number: the chat is picked in WhatsApp.
export function receiptMessage(s: ReceiptShare, origin: string, country: Country | null): { url: string; text: string; to: string; toParent: boolean; hasNumber: boolean } {
  const { phone, toParent } = pickRecipient(s.person, raw => waDigits(raw, country))
  const to = (toParent ? s.person.guardian_name : s.person.full_name)?.trim() || ''
  const text = greet(to.split(/\s+/)[0],
    `receipt ${s.receipt_no} · ${formatMoneyExact(s.total, s.currency)} received for ${paidForText(s.lines)}.\nView: ${origin}${receiptPath(s.share_token)}`, country)
  return { url: `https://wa.me/${phone ?? ''}?text=${encodeURIComponent(text)}`, text, to, toParent, hasNumber: !!phone }
}

// ── Settings: receipt prefix and address ───────────────────────────────────────────────────────────────────

// Same as receipt_period() in the database: India 26-27 (from April), elsewhere 2027
export function receiptYear(country: Country | null, today: string): string {
  const [y, m] = today.split('-').map(Number)
  if ((country ?? 'IN') !== 'IN') return String(y)
  const from = m >= 4 ? y : y - 1
  return `${String(from % 100).padStart(2, '0')}-${String((from + 1) % 100).padStart(2, '0')}`
}
// What record_payment uses while no prefix is set
export const defaultPrefix = (slug: string | null | undefined, name: string | null | undefined) =>
  (slug ?? name ?? '').replace(/[^A-Za-z0-9]/g, '').toUpperCase().slice(0, 12) || 'CB'
export const cleanPrefix = (raw: string) => raw.replace(/\s+/g, '').toUpperCase()
export function prefixProblem(prefix: string): string {
  return !prefix || /^[A-Z0-9-]{2,12}$/.test(prefix) ? '' : 'Use 2 to 12 letters, numbers or -'
}
export const ADDRESS_MAX = 300
