// On hold / back from hold (supabase/migrations/20261207150000_member_holds.sql). All company types; gyms call it a
// freeze, the app says "On hold". One member_holds row per hold period; ended_on null = on hold now.
//
// On hold = paused, expected back: counts toward the place limit and CoachBoard billing (NOT archived), but is left out
// of today's attendance / batch lists, Not seen and missed-class counts, fee reminders and exam picking.
// Belt clock: hold days are added to the wait for the next belt (beltEligibleOn). rank_achieved_on is never moved.
//
// Day counting: a hold covers its start day up to, but not including, the day they're back (ended_on). An open hold
// runs up to today (not counted). So a same-day hold is 0 days and 1 Feb → 2 Mar is 29 days.
// Months in labels and in the belt gap are 30 days (same as lib/belts.ts DAYS_PER_MONTH: "3 months" = 90 days;
// kept here too so lib/belts.ts can import this file without a cycle).
// Pure helpers except openHolds / loadHolds (one Supabase read each), so scripts/check-holds.ts can run them.
// Dates are 'YYYY-MM-DD' strings.

import type { SupabaseClient } from '@supabase/supabase-js'
import { type Country, formatDate } from './locale'
import { membershipStatus, type MembershipLike } from './dojo-home'

export type MemberHold = {
  id: string
  company_id: string
  profile_id: string
  started_on: string
  expected_return_on: string | null
  ended_on: string | null
  reason: string | null
  note: string | null
  plan_extended_days: number | null
  created_by?: string | null
  ended_by?: string | null
  created_at?: string
}
export const HOLD_COLUMNS = 'id, company_id, profile_id, started_on, expected_return_on, ended_on, reason, note, plan_extended_days, created_by, ended_by, created_at'
const DAYS_PER_MONTH = 30
export const HOLD_REASONS = ['Exams', 'Travel', 'Health', 'Fees', 'Other'] as const
export const HOLD_NOTE_MAX = 200

export type HoldDates = Pick<MemberHold, 'started_on' | 'ended_on'>

// ── Dates ──────────────────────────────────────────────────────────────────────────────────────────────────

const utc = (d: string) => { const [y, m, dd] = d.slice(0, 10).split('-').map(Number); return Date.UTC(y, m - 1, dd) }
export const dayDiff = (from: string, to: string) => Math.round((utc(to) - utc(from)) / 86_400_000)
export function addDaysIso(date: string, days: number): string {
  return new Date(utc(date) + days * 86_400_000).toISOString().slice(0, 10)
}
const later = (a: string, b: string) => (a > b ? a : b)
const earlier = (a: string, b: string) => (a < b ? a : b)

// ── Lengths ────────────────────────────────────────────────────────────────────────────────────────────────

export const isOpen = (h: Pick<MemberHold, 'ended_on'>) => !h.ended_on

// "18 days", "1 day", "2 months 7 days", "1 month" (30-day months)
export function daysLabel(days: number): string {
  const d = Math.max(0, Math.round(days))
  const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`
  if (d < DAYS_PER_MONTH) return plural(d, 'day')
  const months = Math.floor(d / DAYS_PER_MONTH)
  const rest = d % DAYS_PER_MONTH
  return rest ? `${plural(months, 'month')} ${plural(rest, 'day')}` : plural(months, 'month')
}

// How long a hold is (or has been so far): start day counted, end day not; an open hold runs to today
export function holdLength(hold: HoldDates, today: string): { days: number; label: string } {
  const end = hold.ended_on || today
  const days = Math.max(0, dayDiff(hold.started_on, end))
  return { days, label: daysLabel(days) }
}

// Lifetime days on hold
export function totalHoldDays(holds: HoldDates[], today: string): number {
  return holds.reduce((n, h) => n + holdLength(h, today).days, 0)
}

// Days on hold inside [from, to): each hold clipped to the range; an open hold runs to `to`
export function holdDaysBetween(holds: HoldDates[], from: string, to: string): number {
  let n = 0
  for (const h of holds) {
    const s = later(h.started_on, from)
    const e = earlier(h.ended_on || to, to)
    if (e > s) n += dayDiff(s, e)
  }
  return n
}

// Is this day inside a hold? (start day yes, the "back on" day no; open hold: every day from the start)
export function onHoldOn(holds: HoldDates[], date: string): boolean {
  return holds.some(h => h.started_on <= date && (!h.ended_on || date < h.ended_on))
}

// The member's open hold, or null
export function openHoldOf<H extends HoldDates>(holds: H[]): H | null {
  return holds.find(h => !h.ended_on) ?? null
}

// ── Status ─────────────────────────────────────────────────────────────────────────────────────────────────

export type MemberStatus = 'on_hold' | 'active' | 'expiring' | 'expired' | 'none'

// On hold wins over Active / Expiring / Expired while the hold is open
// Fees off (lib/features.ts feesOn, 13 Dec): no fee status at all, so everyone not on hold is Active.
export function memberStatus(m: MembershipLike | null, openHold: unknown, today: Date = new Date(), fees: boolean = true): MemberStatus {
  if (openHold) return 'on_hold'
  if (!fees) return 'active'
  return membershipStatus(m, today)
}

// ── Belt clock ─────────────────────────────────────────────────────────────────────────────────────────────

// The day the student can sit the next belt: belt date + gap (30-day months) + days on hold since the belt date.
// Only holds before that day count (a hold after they were already eligible doesn't push it); a hold that started
// before the belt date counts only from the belt date. While a hold is open the date moves forward each day.
// null when the belt date isn't known.
export function beltEligibleOn(
  student: { rank_achieved_on?: string | null },
  holds: HoldDates[],
  gapMonths: number | null | undefined,
  today: string,
): { date: string; base: string; holdDays: number } | null {
  const since = (student.rank_achieved_on || '').slice(0, 10)
  if (!since) return null
  const base = addDaysIso(since, Math.max(0, gapMonths || 0) * DAYS_PER_MONTH)
  // Open hold runs to today (not counted)
  const closed = holds.map(h => (h.ended_on ? h : { started_on: h.started_on, ended_on: later(today, h.started_on) }))
  let holdDays = 0
  for (let i = 0; i < 100; i++) {
    const until = addDaysIso(base, holdDays)
    const next = holdDaysBetween(closed, since, until)
    if (next === holdDays) break
    holdDays = next
  }
  return { date: addDaysIso(base, holdDays), base, holdDays }
}

// ── Checks for the sheets ──────────────────────────────────────────────────────────────────────────────────

const isIso = (v: unknown): v is string => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v)

// Put on hold: from today or earlier, not before they joined; expected back after From
export function holdStartProblem(d: { from: string; back?: string | null; joined?: string | null; note?: string | null }, today: string): string | null {
  if (!isIso(d.from)) return 'Pick the day the hold starts.'
  if (d.from > today) return "The hold can't start in the future."
  const joined = (d.joined || '').slice(0, 10)
  if (joined && d.from < joined) return `The hold can't start before they joined.`
  if (d.back && !isIso(d.back)) return 'Pick a real expected back date.'
  if (d.back && d.back <= d.from) return 'Expected back must be after the start.'
  if ((d.note || '').trim().length > HOLD_NOTE_MAX) return `Keep the note under ${HOLD_NOTE_MAX} characters.`
  return null
}

// Back from hold: on or after the start, not in the future
export function holdEndProblem(back: string, hold: HoldDates, today: string): string | null {
  if (!isIso(back)) return 'Pick the day they are back.'
  if (back < hold.started_on) return "Back on can't be before the hold started."
  if (back > today) return "Back on can't be in the future."
  return null
}

// Days to extend the plan: whole number, 0 or more
export function extendDaysValue(v: string): number | null {
  const t = (v || '').trim()
  if (t === '') return 0
  if (!/^\d+$/.test(t)) return null
  const n = Number(t)
  return n > 3650 ? null : n
}

// ── Text ───────────────────────────────────────────────────────────────────────────────────────────────────

// "On hold since 12 Jan · 18 days"
export function holdChipText(hold: HoldDates, today: string, country: Country | null): string {
  return `On hold since ${formatDate(hold.started_on, country, 'dayMonth')} · ${holdLength(hold, today).label}`
}

// "Back ~1 Mar" and whether that day has passed (red)
export function expectedBackText(hold: Pick<MemberHold, 'expected_return_on' | 'ended_on'>, today: string, country: Country | null): { text: string; overdue: boolean } | null {
  if (hold.ended_on || !hold.expected_return_on) return null
  return { text: `Back ~${formatDate(hold.expected_return_on, country, 'dayMonth')}`, overdue: hold.expected_return_on < today }
}

// "12 Jan – 20 Mar" (open: "12 Jan – now")
export function holdRangeText(hold: HoldDates, country: Country | null): string {
  return `${formatDate(hold.started_on, country, 'dayMonth')} – ${hold.ended_on ? formatDate(hold.ended_on, country, 'dayMonth') : 'now'}`
}

// ── Reads ──────────────────────────────────────────────────────────────────────────────────────────────────

// Open holds of a gym, by member: one query. null = the table isn't there yet (SQL not run) or can't be read.
export async function openHolds(db: SupabaseClient, companyId: string): Promise<Record<string, MemberHold> | null> {
  const { data, error } = await db.from('member_holds').select(HOLD_COLUMNS).eq('company_id', companyId).is('ended_on', null)
  if (error) return null
  return Object.fromEntries(((data || []) as MemberHold[]).map(h => [h.profile_id, h]))
}

// Every hold of a gym (open and past) by member, optionally only those touching [from, to]. null = not there yet.
export async function loadHolds(db: SupabaseClient, companyId: string, range?: { from: string; to: string }): Promise<Record<string, MemberHold[]> | null> {
  let q = db.from('member_holds').select(HOLD_COLUMNS).eq('company_id', companyId)
  if (range) q = q.lte('started_on', range.to).or(`ended_on.is.null,ended_on.gt.${range.from}`)
  const { data, error } = await q
  if (error) return null
  return groupHolds((data || []) as MemberHold[])
}

export function groupHolds<H extends { profile_id: string; started_on: string }>(rows: H[]): Record<string, H[]> {
  const out: Record<string, H[]> = {}
  for (const h of rows) (out[h.profile_id] ||= []).push(h)
  for (const k of Object.keys(out)) out[k].sort((a, b) => b.started_on.localeCompare(a.started_on))
  return out
}

// The list without members on hold on that day (holds by member from loadHolds; null = no table = everyone)
export function notOnHold<S extends { id: string }>(list: S[], holds: Record<string, HoldDates[]> | null | undefined, date: string): S[] {
  if (!holds) return list
  return list.filter(s => !onHoldOn(holds[s.id] || [], date))
}

// Holds as leave days (lib/leave.ts StudentLeave shape) for the lists that already skip leave: class reports, a
// student's month by month, the absentee rules. A hold covers started_on up to the day before ended_on; an open hold
// runs to `upTo`. A same-day hold (0 days) gives nothing.
export function holdsAsLeaves(holds: Pick<MemberHold, 'id' | 'profile_id' | 'started_on' | 'ended_on'>[], upTo: string) {
  return holds.flatMap(h => {
    const last = h.ended_on ? addDaysIso(h.ended_on, -1) : upTo
    if (last < h.started_on) return []
    return [{ id: `hold-${h.id}`, profile_id: h.profile_id, from_date: h.started_on, to_date: last, note: 'On hold', cancelled_at: null }]
  })
}
