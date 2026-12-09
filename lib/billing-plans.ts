// Plans, billable students and the plan meter (ROADMAP #122, phase 1: count, snapshot, display;
// supabase/migrations/20261207180000_billable_counts.sql). Pure helpers, no Supabase calls, so
// scripts/check-billing-plans.ts can run them.
//
// Billable = active + on hold (every non-archived client). Archived students are free.
// Meter states (limit = the plan's max_students, grace = dojo_subscriptions.grace_students, default 5):
//   normal       billable <= limit - 5
//   approaching  limit - 5 < billable <= limit          (amber)
//   grace        limit < billable <= limit + grace      (orange)
//   over         billable > limit + grace               (red: "Next month may move to <next plan>")
// Money is in paise (integers) everywhere; formatPaise shows it in ₹ with Indian grouping.

export type Plan = {
  id: string
  code: string
  name: string
  max_students: number
  price_paise: number
  sort_order: number
  is_active: boolean
}
export const PLAN_COLUMNS = 'id, code, name, max_students, price_paise, sort_order, is_active'

export type DojoSubscription = {
  id: string
  company_id: string
  plan_id: string
  discount_paise: number
  grace_students: number
  due_day: number
  started_on: string
  notes: string | null
  created_at?: string
  updated_at?: string
}
export const SUBSCRIPTION_COLUMNS = 'id, company_id, plan_id, discount_paise, grace_students, due_day, started_on, notes, created_at, updated_at'

export type BillableCounts = {
  company_id: string
  active_count: number
  on_hold_count: number
  archived_count: number
  billable_count: number
}
export const COUNT_COLUMNS = 'company_id, active_count, on_hold_count, archived_count, billable_count'

export type Snapshot = BillableCounts & { id: string; snapshot_date: string; plan_id: string | null; created_at?: string }
export const SNAPSHOT_COLUMNS = 'id, company_id, snapshot_date, active_count, on_hold_count, archived_count, billable_count, plan_id, created_at'

export const APPROACHING_WINDOW = 5   // amber from limit - 5 (fixed)
export const DEFAULT_GRACE = 5

export type MeterState = 'normal' | 'approaching' | 'grace' | 'over'

export function meterState(billable: number, limit: number, grace: number = DEFAULT_GRACE): MeterState {
  if (billable > limit + grace) return 'over'
  if (billable > limit) return 'grace'
  if (billable > limit - APPROACHING_WINDOW) return 'approaching'
  return 'normal'
}

// The next active plan up by sort_order; null = already the biggest
export function nextPlan(plans: Plan[], current: Plan | null | undefined): Plan | null {
  if (!current) return null
  return plans.filter(p => p.is_active && p.sort_order > current.sort_order)
    .sort((a, b) => a.sort_order - b.sort_order)[0] ?? null
}

// Monthly price after the discount, never below 0
export function monthlyPaise(plan: Pick<Plan, 'price_paise'> | null | undefined, sub: Pick<DojoSubscription, 'discount_paise'> | null | undefined): number {
  if (!plan) return 0
  return Math.max(0, plan.price_paise - Math.max(0, sub?.discount_paise || 0))
}

// ₹2,750 / ₹3,999.50 / ₹1,23,456 (paise shown only when not a whole rupee)
export function formatPaise(paise: number): string {
  const sign = paise < 0 ? '-' : ''
  const abs = Math.abs(Math.round(paise))
  const rupees = Math.floor(abs / 100)
  const rest = abs % 100
  const grouped = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 0 }).format(rupees)
  return `${sign}₹${grouped}${rest ? '.' + String(rest).padStart(2, '0') : ''}`
}

// '2,750' → 275000; '3999.5' → 399950; '' → 0; anything else → null
export function rupeesToPaise(text: string): number | null {
  const t = (text || '').replace(/[₹,\s]/g, '')
  if (t === '') return 0
  if (!/^\d+(\.\d{1,2})?$/.test(t)) return null
  const [r, p = ''] = t.split('.')
  return Number(r) * 100 + Number((p + '00').slice(0, 2))
}

export const STATE_LABEL: Record<MeterState, string> = {
  normal: 'Within plan',
  approaching: 'Approaching limit',
  grace: 'In grace',
  over: 'Over limit',
}

// Tailwind classes per state: bar, badge, text (dark screens)
export const STATE_STYLE: Record<MeterState, { bar: string; badge: string; text: string; row: string }> = {
  normal:      { bar: 'bg-green-500',  badge: 'bg-green-900/50 text-green-300 border-green-800',    text: 'text-green-300',  row: '' },
  approaching: { bar: 'bg-amber-500',  badge: 'bg-amber-900/50 text-amber-300 border-amber-800',    text: 'text-amber-300',  row: '' },
  grace:       { bar: 'bg-orange-500', badge: 'bg-orange-900/50 text-orange-300 border-orange-700', text: 'text-orange-300', row: 'bg-orange-950/40' },
  over:        { bar: 'bg-red-500',    badge: 'bg-red-900/50 text-red-300 border-red-800',          text: 'text-red-300',    row: 'bg-red-950/40' },
}

// Sort order for "by state": worst first
export const STATE_RANK: Record<MeterState, number> = { over: 0, grace: 1, approaching: 2, normal: 3 }

// The message under the meter (null when normal)
export function stateMessage(state: MeterState, opts: { billable: number; limit: number; grace: number; next: Plan | null; word?: string }): string | null {
  const word = opts.word || 'students'
  const left = opts.limit - opts.billable
  if (state === 'approaching') return left === 0 ? `You're at your plan limit of ${opts.limit}.` : `${left} ${word} left on your plan.`
  if (state === 'grace') return `${opts.billable - opts.limit} over your plan, within the ${opts.grace}-${word.replace(/s$/, '')} grace.`
  if (state === 'over') return opts.next ? `Next month may move to ${opts.next.name} (up to ${opts.next.max_students}).` : `Over your plan limit. We'll be in touch.`
  return null
}

// "Small plan · up to 60 (+5 grace) · ₹2,750/month"
export function planLine(plan: Plan, sub: Pick<DojoSubscription, 'discount_paise' | 'grace_students'>): string {
  return `${plan.name} plan · up to ${plan.max_students} (+${sub.grace_students} grace) · ${formatPaise(monthlyPaise(plan, sub))}/month`
}

// Snapshots from the last `days` days up to `today` ('YYYY-MM-DD'), oldest first
export function recentSnapshots<S extends { snapshot_date: string }>(rows: S[], today: string, days: number): S[] {
  const from = daysBefore(today, days - 1)
  return rows.filter(r => r.snapshot_date >= from && r.snapshot_date <= today).sort((a, b) => a.snapshot_date.localeCompare(b.snapshot_date))
}

// 'YYYY-MM-DD' n days before another 'YYYY-MM-DD' (UTC arithmetic, no time zone shift)
export function daysBefore(iso: string, n: number): string {
  return new Date(Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10)) - n * 86_400_000).toISOString().slice(0, 10)
}

// Owner / partner home line near the client limit (companies.client_limit = the places the app allows; active + on
// hold use one each, archived don't). Shown from 5 places before the limit (amber), red once every place is used.
// null = not near: show nothing. The owner never sees the CoachBoard plan or price, only their places.
export type PlacesNotice = { level: 'near' | 'full'; text: string }
export function placesNotice(used: number, limit: number | null | undefined, word = 'students'): PlacesNotice | null {
  if (!limit || limit <= 0) return null
  if (used >= limit) return { level: 'full', text: `All ${limit} places used. Contact CoachBoard to add more ${word}.` }
  if (used >= limit - APPROACHING_WINDOW) return { level: 'near', text: `${used} of ${limit} places used. Contact CoachBoard for more.` }
  return null
}

// Today in India ('YYYY-MM-DD'): snapshots are dated in IST
export function istToday(now: Date = new Date()): string {
  return new Date(now.getTime() + 330 * 60_000).toISOString().slice(0, 10)
}
