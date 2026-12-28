// Monthly report for gyms (8 Dec 2026, ROADMAP #126): one page per gym per calendar month on how PT coaching
// went and what needs action. Plain numbers, no AI. Pure functions here (check: scripts/check-gym-report.ts);
// loading in lib/gym-report-load.ts, the screen in app/company/reports/gym-report.tsx, the PDF in
// lib/gym-report-pdf.ts.
//
// Rules (task file 8 Dec, Anand):
// - Months are calendar months in India time (no company timezone is stored): dates are 'YYYY-MM-DD' in IST.
// - The current month is live ("so far", counted to today) and never saved. A past month is saved once as JSON in
//   monthly_reports (`data` = GymReportData, PT section only) and read from there; Recalculate refreshes it.
// - The membership section is never saved (fee amounts must not reach managers without the money switch):
//   membershipSection() runs live, only for people who can see money.
// - Exercises match on a trimmed, lower-case name (exerciseKey), so "Bench Press" and "bench press " are one.

import { addDaysIso, dayDiff, onHoldOn, type HoldDates } from './holds'
import { heaviestSet, setsOf } from './exercise-logs'
import { type PayLine, balancesOf, paidByPeriod, receivedIn, toMinor } from './payments'

export const REPORT_VERSION = 1      // bump when GymReportData's shape changes (older saved rows are recalculated)
export const REGULAR_SESSIONS = 4    // "regular" = at least this many sessions in the month
export const AT_RISK_DAYS = 14       // no session in the last 14 days = at risk
export const LIST_CAP = 10           // action lists show 10 rows, then "+N more"

// ── Dates (IST) ──────────────────────────────────────────────────────────────────────────────────────────────

// Today in India (the report's clock), 'YYYY-MM-DD'
export function istToday(now: Date = new Date()): string {
  return new Date(now.getTime() + 330 * 60_000).toISOString().slice(0, 10)
}
// A timestamptz as its India date
export function istDate(ts: string | null | undefined): string | null {
  if (!ts) return null
  if (/^\d{4}-\d{2}-\d{2}$/.test(ts)) return ts
  const t = new Date(ts).getTime()
  return isNaN(t) ? null : new Date(t + 330 * 60_000).toISOString().slice(0, 10)
}

// "2026-11" → first / last day
export function monthRange(month: string): { from: string; to: string } {
  const [y, m] = month.split('-').map(Number)
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate()
  const mm = String(m).padStart(2, '0')
  return { from: `${y}-${mm}-01`, to: `${y}-${mm}-${String(last).padStart(2, '0')}` }
}
export function prevMonth(month: string): string {
  const [y, m] = month.split('-').map(Number)
  return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, '0')}`
}
// The month as stored in monthly_reports.month (first day)
export const monthKey = (month: string) => `${month}-01`
export const isCurrentMonth = (month: string, today: string) => month === today.slice(0, 7)
// The day the report is counted to: the month's last day, or today for the current month
export function asOfDay(month: string, today: string): string {
  const { to } = monthRange(month)
  return to < today ? to : today
}

// ── Inputs ───────────────────────────────────────────────────────────────────────────────────────────────────

export type ReportClient = {
  id: string
  full_name: string
  created_at?: string | null      // tracking start (lib/member-dates.ts trackingSince)
  archived_at?: string | null
  left_on?: string | null
  primary_coach_id?: string | null
}
export type ReportSession = { client_id: string; session_date: string; logged_by?: string | null }
export type ReportLog = {
  client_id: string
  session_date: string
  exercise_name: string
  set_details?: unknown
  sets?: number | null
  reps?: number | null
  weight?: number | null
}
export type ReportStaff = { id: string; full_name: string; role: string; archived_at?: string | null }

// ── Output (saved as monthly_reports.data) ────────────────────────────────────────────────────────────────────

export type CoachRow = { id: string; name: string; role: string; sessions: number; clients: number }
export type AtRiskRow = { id: string; name: string; coach: string | null; lastSession: string | null; days: number }
export type StalledRow = { id: string; name: string; coach: string | null; sessions: number; reason: 'flat' | 'no_weights' }
export type LowRow = { id: string; name: string; sessions: number }

export type GymReportData = {
  version: number
  month: string                  // "2026-11"
  from: string
  asOf: string                   // last day counted (month end, or today when live)
  tiles: {
    activePt: number
    newPt: number
    droppedPt: number
    sessions: number
    regularCount: number
    regularBase: number          // active PT clients not on hold on asOf
    regularPct: number | null    // null when regularBase is 0
    progressing: number
  }
  coaches: CoachRow[] | null     // null = individual coach (no table)
  clientLogged: number           // sessions the clients logged themselves
  atRisk: AtRiskRow[]
  stalled: StalledRow[]
  lowLogging: LowRow[] | null    // null = hidden (fewer than 2 coaches)
  avgPerCoach: number | null
}

export const exerciseKey = (name: string) => name.trim().toLowerCase().replace(/\s+/g, ' ')

// Heaviest kg per exercise in a list of logs: { key: kg }
export function bestWeights(logs: ReportLog[]): Record<string, number> {
  const out: Record<string, number> = {}
  for (const l of logs) {
    const kg = heaviestSet(setsOf(l))?.kg ?? null
    if (!kg || kg <= 0) continue
    const k = exerciseKey(l.exercise_name || '')
    if (!k) continue
    if (!(k in out) || kg > out[k]) out[k] = kg
  }
  return out
}

// At least one exercise heavier this month than last month (both months have a weight)
export function isProgressing(thisMonth: Record<string, number>, lastMonth: Record<string, number>): boolean {
  return Object.keys(thisMonth).some(k => k in lastMonth && thisMonth[k] > lastMonth[k])
}

// Joined on / dropped on (IST dates). A past member added after they left (left_on before created) is left out.
function lifeOf(c: ReportClient): { joined: string | null; dropped: string | null; ignore: boolean } {
  const joined = istDate(c.created_at)
  const dropped = c.archived_at ? (c.left_on?.slice(0, 10) || istDate(c.archived_at)) : null
  return { joined, dropped, ignore: !!(joined && dropped && dropped < joined) }
}
// On the books on `day`: joined by then and not dropped by then
export function activeOn(c: ReportClient, day: string): boolean {
  const { joined, dropped, ignore } = lifeOf(c)
  if (ignore) return false
  if (joined && joined > day) return false
  return !dropped || dropped > day
}

export function buildGymReport(input: {
  month: string
  today: string                  // IST today
  clients: ReportClient[]        // every PT client of the gym, archived too
  sessions: ReportSession[]      // PT sessions from the previous month's first day to asOf
  earlierLast?: Record<string, string>   // last session before that window, for at-risk clients without one in it
  logs: ReportLog[]              // exercise logs of those sessions (session_date filled in)
  staff: ReportStaff[]
  holds?: Record<string, HoldDates[]> | null
  soloCoach?: boolean            // individual coach company: no coach table / low logging
}): GymReportData {
  const { month, today, clients } = input
  const { from } = monthRange(month)
  const asOf = asOfDay(month, today)
  const prev = monthRange(prevMonth(month))
  const held = (id: string) => !!input.holds && onHoldOn(input.holds[id] || [], asOf)
  const staffById = new Map(input.staff.map(s => [s.id, s]))
  const coachName = (c: ReportClient) => (c.primary_coach_id && staffById.get(c.primary_coach_id)?.full_name) || null

  const inMonth = input.sessions.filter(s => s.session_date.slice(0, 10) >= from && s.session_date.slice(0, 10) <= asOf)
  const perClient: Record<string, number> = {}
  for (const s of inMonth) perClient[s.client_id] = (perClient[s.client_id] || 0) + 1

  const active = clients.filter(c => activeOn(c, asOf))
  let newPt = 0, droppedPt = 0
  for (const c of clients) {
    const { joined, dropped, ignore } = lifeOf(c)
    if (ignore) continue
    if (joined && joined >= from && joined <= asOf) newPt++
    if (dropped && dropped >= from && dropped <= asOf) droppedPt++
  }

  // Weights: this month vs last month, per client
  const logsThis: Record<string, ReportLog[]> = {}
  const logsLast: Record<string, ReportLog[]> = {}
  for (const l of input.logs) {
    const d = l.session_date.slice(0, 10)
    if (d >= from && d <= asOf) (logsThis[l.client_id] ||= []).push(l)
    else if (d >= prev.from && d <= prev.to) (logsLast[l.client_id] ||= []).push(l)
  }
  const progressingIds = new Set(active.filter(c =>
    isProgressing(bestWeights(logsThis[c.id] || []), bestWeights(logsLast[c.id] || []))).map(c => c.id))

  const base = active.filter(c => !held(c.id))
  const regularCount = base.filter(c => (perClient[c.id] || 0) >= REGULAR_SESSIONS).length

  // At risk: no session in the last AT_RISK_DAYS days (as of asOf); new clients get those days first
  const lastSession: Record<string, string> = { ...(input.earlierLast || {}) }
  for (const s of input.sessions) {
    const d = s.session_date.slice(0, 10)
    if (d <= asOf && (!lastSession[s.client_id] || d > lastSession[s.client_id])) lastSession[s.client_id] = d
  }
  const atRisk: AtRiskRow[] = base.flatMap(c => {
    const last = lastSession[c.id] || null
    const since = last ?? lifeOf(c).joined
    if (!since) return []
    const days = dayDiff(since, asOf)
    if (days < AT_RISK_DAYS) return []
    return [{ id: c.id, name: c.full_name, coach: coachName(c), lastSession: last, days }]
  }).sort((a, b) => (a.lastSession ? 1 : 0) - (b.lastSession ? 1 : 0) || b.days - a.days || a.name.localeCompare(b.name))

  const stalled: StalledRow[] = base
    .filter(c => (perClient[c.id] || 0) >= REGULAR_SESSIONS && !progressingIds.has(c.id))
    .map(c => ({
      id: c.id, name: c.full_name, coach: coachName(c), sessions: perClient[c.id] || 0,
      reason: (Object.keys(bestWeights(logsThis[c.id] || [])).length ? 'flat' : 'no_weights') as StalledRow['reason'],
    }))
    .sort((a, b) => b.sessions - a.sessions || a.name.localeCompare(b.name))

  // Sessions per coach (any staff login that logged); a client's own sessions are counted apart
  const ptIds = new Set(clients.map(c => c.id))
  const byStaff: Record<string, { sessions: number; clients: Set<string> }> = {}
  let clientLogged = 0
  for (const s of inMonth) {
    const who = s.logged_by && s.logged_by !== s.client_id && !ptIds.has(s.logged_by) ? s.logged_by : null
    if (!who) { clientLogged++; continue }
    const row = (byStaff[who] ||= { sessions: 0, clients: new Set() })
    row.sessions++
    row.clients.add(s.client_id)
  }
  let coaches: CoachRow[] | null = null
  let lowLogging: LowRow[] | null = null
  let avgPerCoach: number | null = null
  if (!input.soloCoach) {
    const ids = new Set(Object.keys(byStaff))
    for (const s of input.staff) if (s.role === 'coach' && !s.archived_at) ids.add(s.id)
    coaches = [...ids].map(id => {
      const st = staffById.get(id)
      return { id, name: st?.full_name || 'Former staff', role: st?.role || 'staff', sessions: byStaff[id]?.sessions || 0, clients: byStaff[id]?.clients.size || 0 }
    }).sort((a, b) => b.sessions - a.sessions || a.name.localeCompare(b.name))
    const coachRows = coaches.filter(c => c.role === 'coach')
    if (coachRows.length >= 2) {
      const avg = coachRows.reduce((n, c) => n + c.sessions, 0) / coachRows.length
      avgPerCoach = Math.round(avg * 10) / 10
      lowLogging = coachRows.filter(c => c.sessions < avg / 2).map(c => ({ id: c.id, name: c.name, sessions: c.sessions }))
        .sort((a, b) => a.sessions - b.sessions || a.name.localeCompare(b.name))
    }
  }

  return {
    version: REPORT_VERSION,
    month, from, asOf,
    tiles: {
      activePt: active.length, newPt, droppedPt,
      sessions: inMonth.length,
      regularCount, regularBase: base.length,
      regularPct: base.length ? Math.round((regularCount / base.length) * 100) : null,
      progressing: progressingIds.size,
    },
    coaches, clientLogged, atRisk, stalled, lowLogging, avgPerCoach,
  }
}

// ── Change vs the previous month's saved report ─────────────────────────────────────────────────────────────

export type TileKey = 'activePt' | 'sessions' | 'regularPct' | 'progressing'
export type Change = { arrow: '▲' | '▼' | '–'; text: string; up: boolean | null }

// ▲ 3 / ▼ 2 / – (no change). null = no previous saved report (shown as "–")
export function tileChange(now: GymReportData, before: GymReportData | null | undefined, key: TileKey): Change | null {
  if (!before?.tiles) return null
  const a = now.tiles[key], b = before.tiles[key]
  if (a == null || b == null) return null
  const diff = a - b
  const unit = key === 'regularPct' ? ' pts' : ''
  if (diff === 0) return { arrow: '–', text: 'same as last month', up: null }
  return { arrow: diff > 0 ? '▲' : '▼', text: `${Math.abs(diff)}${unit} vs last month`, up: diff > 0 }
}

// A list capped at LIST_CAP: the rows shown and how many more
export function capped<T>(rows: T[], cap = LIST_CAP): { rows: T[]; more: number } {
  return { rows: rows.slice(0, cap), more: Math.max(0, rows.length - cap) }
}

// Is this saved data usable as is (same version)?
export function usableSnapshot(data: unknown): data is GymReportData {
  return !!data && typeof data === 'object' && (data as GymReportData).version === REPORT_VERSION && !!(data as GymReportData).tiles
}

// ── Membership section (live, never saved; only for people who can see money) ──────────────────────────────

export type ReportMembership = { id?: string; profile_id: string; plan_type?: string | null; amount_paid?: number | string | null; currency?: string | null; start_date: string; end_date: string; created_at?: string | null; cancelled_at?: string | null }
export type MembershipSection = {
  collected: { currency: string; amount: number }[]   // money received in the month (lib/payments.ts receivedIn, = dashboard "This month")
  collectedCount: number
  balances: StillDue['balances']
  balanceTotal: StillDue['balanceTotal']
  overdue: StillDue['ended']
  overdueTotal: { currency: string; amount: number }[]
  renewals: { id: string; name: string; endDate: string; plan: string | null; amount: number; currency: string }[]
}

function sumByCurrency(rows: { amount: number; currency: string }[]): { currency: string; amount: number }[] {
  const m = new Map<string, number>()
  for (const r of rows) m.set(r.currency, (m.get(r.currency) || 0) + toMinor(r.amount))
  return [...m.entries()].filter(([, a]) => a > 0).map(([currency, amount]) => ({ currency, amount: amount / 100 }))
}

export type StillDue = {
  // Periods with something left to pay
  balances: { id: string; name: string; period: { start_date: string; end_date: string }; due: number; price: number; currency: string }[]
  balanceTotal: { currency: string; amount: number }[]
  // The last period has ended and there is no newer one, at its price
  ended: { id: string; name: string; endDate: string; amount: number; currency: string }[]
  endedTotal: { currency: string; amount: number }[]
}

// Fee periods that were on the books on a day: started by then, or already recorded (renewed early). today: all of them
const recordedBy = (m: ReportMembership, asOf: string, today: string) =>
  !m.cancelled_at && (asOf >= today || m.start_date.slice(0, 10) <= asOf || (!!m.created_at && m.created_at.slice(0, 10) <= asOf))
const onBooks = (clients: ReportClient[], asOf: string, holds: Record<string, HoldDates[]> | null | undefined) =>
  clients.filter(c => activeOn(c, asOf) && !(holds && onHoldOn(holds[c.id] || [], asOf)))
const latestOf = (list: ReportMembership[] | undefined) => [...(list || [])].sort((a, b) =>
  b.start_date.localeCompare(a.start_date) || (b.created_at || '').localeCompare(a.created_at || ''))[0] || null
function byProfile(memberships: ReportMembership[], asOf: string, today: string): Record<string, ReportMembership[]> {
  const out: Record<string, ReportMembership[]> = {}
  for (const m of memberships) if (recordedBy(m, asOf, today)) (out[m.profile_id] ||= []).push(m)
  return out
}

// What was still due on a day. The Money page and the monthly report both use this, so they can't differ.
// Archived and on-hold people are left out. Payments made after that day don't count.
export function stillDue(input: {
  asOf: string
  today: string
  clients: ReportClient[]
  memberships: ReportMembership[]
  received: PayLine[]
  baseCurrency: string
  holds?: Record<string, HoldDates[]> | null
}): StillDue {
  const { asOf, today } = input
  const periods = byProfile(input.memberships, asOf, today)
  const paid = paidByPeriod(asOf >= today ? input.received : input.received.filter(l => l.issued_on <= asOf))
  const cur = (m: { currency?: string | null }) => m.currency || input.baseCurrency
  const balances: StillDue['balances'] = []
  const ended: StillDue['ended'] = []
  for (const c of onBooks(input.clients, asOf, input.holds)) {
    const rows = (periods[c.id] || []).flatMap(m => m.id && m.amount_paid != null ? [{ ...m, id: m.id, plan_type: m.plan_type || undefined, amount_paid: Number(m.amount_paid) || 0 }] : [])
    for (const b of balancesOf(rows, paid)) {
      balances.push({ id: c.id, name: c.full_name, period: { start_date: b.period.start_date, end_date: b.period.end_date }, due: b.due, price: b.price, currency: cur(b.period) })
    }
    const last = latestOf(periods[c.id])
    if (last && last.end_date.slice(0, 10) < asOf) {
      ended.push({ id: c.id, name: c.full_name, endDate: last.end_date.slice(0, 10), amount: Number(last.amount_paid) || 0, currency: cur(last) })
    }
  }
  balances.sort((a, b) => a.period.start_date.localeCompare(b.period.start_date) || a.name.localeCompare(b.name))
  ended.sort((a, b) => a.endDate.localeCompare(b.endDate) || a.name.localeCompare(b.name))
  return {
    balances, balanceTotal: sumByCurrency(balances.map(b => ({ amount: b.due, currency: b.currency }))),
    ended, endedTotal: sumByCurrency(ended),
  }
}

export function membershipSection(input: {
  month: string
  today: string
  clients: ReportClient[]          // every client of the gym (members and PT), archived too
  memberships: ReportMembership[]
  received: PayLine[]              // the gym's payments (lib/payments-load.ts loadPayLines)
  baseCurrency: string
  holds?: Record<string, HoldDates[]> | null
}): MembershipSection {
  const { from, to } = monthRange(input.month)
  const asOf = asOfDay(input.month, input.today)
  // The whole month, like the home page and the Money page
  const received = receivedIn(input.received, from, to, input.baseCurrency)
  const due = stillDue({ ...input, asOf })
  const periods = byProfile(input.memberships, asOf, input.today)
  const renewals: MembershipSection['renewals'] = []
  const in30 = addDaysIso(asOf, 30)
  for (const c of onBooks(input.clients, asOf, input.holds)) {
    const m = latestOf(periods[c.id])
    const end = m?.end_date.slice(0, 10)
    if (m && end && end >= asOf && end <= in30) {
      renewals.push({ id: c.id, name: c.full_name, endDate: end, plan: m.plan_type || null, amount: Number(m.amount_paid) || 0, currency: m.currency || input.baseCurrency })
    }
  }
  renewals.sort((a, b) => a.endDate.localeCompare(b.endDate))
  return {
    collected: received.byCurrency,
    collectedCount: received.payments,
    balances: due.balances,
    balanceTotal: due.balanceTotal,
    overdue: due.ended,
    overdueTotal: due.endedTotal,
    renewals,
  }
}
