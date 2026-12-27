// Super Admin activity per company (ROADMAP #129): is each gym / dojo really using the app?
// Every number is counted from rows that already exist (students, attendance, class rows, sessions,
// plans, grading results, staff sign-ins); there is no event log. Counted on the server by
// /api/admin/activity (countUsage below), shown on the Super Admin Dashboard's Companies list.
// Days are calendar days in India time (IST). Check: scripts/check-admin-activity.ts

export type ActivityFlag = 'green' | 'amber' | 'red'

// Green = work in the last 3 days, amber = 4–10 days, red = over 10 days or never (Anand, 11 Dec)
export const GREEN_DAYS = 3
export const AMBER_DAYS = 10

// lastWorkDays = calendar days since the latest work (0 = today), null = never
export function activityFlag(lastWorkDays: number | null): ActivityFlag {
  if (lastWorkDays == null || lastWorkDays > AMBER_DAYS) return 'red'
  return lastWorkDays <= GREEN_DAYS ? 'green' : 'amber'
}

export function flagLabel(lastWorkDays: number | null): string {
  if (lastWorkDays == null) return 'No activity yet'
  if (lastWorkDays <= 0) return 'Active today'
  return lastWorkDays === 1 ? '1 day ago' : `${lastWorkDays} days ago`
}

// "↑ 12 vs 8" / "↓ 3 vs 9" / "= 5" / "new 4" (nothing the week before)
export function trend(curr: number, prev: number): string {
  if (curr === prev) return `= ${curr}`
  if (prev === 0) return `new ${curr}`
  return `${curr > prev ? '↑' : '↓'} ${curr} vs ${prev}`
}

// On hold is billed, archived is not (same rule as #121 / #122)
export const billable = (active: number, onHold: number) => active + onHold

// ---- Counting (server side) ----

export type CompanyCounts = {
  classes7: number          // dojo: roll calls (batch + day) in the last 7 days, today included
  classesPrev7: number      // the 7 days before that
  marks7: number            // dojo: present marks in the last 7 days
  sessions7: number         // gym / coach: sessions logged in the last 7 days
  sessionsPrev7: number
  gradings30: number | null // dojo: grading results recorded in 30 days (null = grading tables not there)
  certificates30: number | null // dojo: certificates entered in 30 days (null = student_certificates not there)
  payments30: number | null // fee payments recorded in 30 days, void ones left out (null = fee_receipts not there)
  paymentsWithRef30: number // of those, with a reference
  staff: number             // owner + partners + coaches, not turned off
  lastStaffLogin: string | null
}

const DAY = 86400000
const IST = 5.5 * 3600000
// IST calendar date (YYYY-MM-DD) of a moment
export const istDate = (t: number | string) => new Date((typeof t === 'number' ? t : new Date(t).getTime()) + IST).toISOString().slice(0, 10)
const minusDays = (iso: string, n: number) => new Date(new Date(iso + 'T00:00:00Z').getTime() - n * DAY).toISOString().slice(0, 10)

export type CountInput = {
  now: number
  companyOf: Map<string, string>     // login id → company id (clients and staff)
  superAdmins: Set<string>           // their work (demos, setup) is left out
  staff: { id: string; company_id: string; archived_at: string | null }[]
  lastSignIn: Map<string, string>    // login id → auth.users.last_sign_in_at
  attendance: { company_id: string; batch_id: string; class_date: string; present: boolean; marked_by: string | null }[]
  batchClasses: { company_id: string; batch_id: string; class_date: string; logged_at: string | null; logged_by: string | null }[]
  sessions: { client_id: string; logged_by: string | null; created_at: string }[]
  gradings: { company_id: string; done_at: string }[] | null  // one row per result recorded; null = tables missing
  certificates: { company_id: string; entered_at: string; entered_by: string | null }[] | null  // null = table missing
  payments?: { company_id: string; created_at: string; created_by: string | null; mode_ref: string | null }[] | null  // numbered receipts, not void
}

export function countUsage(inp: CountInput): Record<string, CompanyCounts> {
  const out: Record<string, CompanyCounts> = {}
  const get = (c: string) => (out[c] ??= {
    classes7: 0, classesPrev7: 0, marks7: 0, sessions7: 0, sessionsPrev7: 0,
    gradings30: inp.gradings ? 0 : null, certificates30: inp.certificates ? 0 : null, payments30: inp.payments ? 0 : null, paymentsWithRef30: 0, staff: 0, lastStaffLogin: null,
  })
  const byMe = (id: string | null) => !!id && inp.superAdmins.has(id)
  const today = istDate(inp.now)
  const from7 = minusDays(today, 6)       // this week = today and the 6 days before
  const from14 = minusDays(today, 13)     // previous week = the 7 days before that
  const week = (d: string) => d > today ? null : d >= from7 ? 'this' : d >= from14 ? 'prev' : null

  // One class taken = a batch on a day with a present mark, or a class row marked as logged
  const classes = new Set<string>()
  for (const a of inp.attendance) {
    if (!a.present || byMe(a.marked_by)) continue
    const w = week(a.class_date)
    if (!w) continue
    if (w === 'this') get(a.company_id).marks7++
    classes.add(`${a.company_id}|${a.batch_id}|${a.class_date}`)
  }
  for (const b of inp.batchClasses) {
    if (b.logged_at && !byMe(b.logged_by) && week(b.class_date)) classes.add(`${b.company_id}|${b.batch_id}|${b.class_date}`)
  }
  for (const key of classes) {
    const [c, , d] = key.split('|')
    if (week(d) === 'this') get(c).classes7++
    else get(c).classesPrev7++
  }

  for (const s of inp.sessions) {
    const c = inp.companyOf.get(s.client_id)
    if (!c || byMe(s.logged_by)) continue
    const w = week(istDate(s.created_at))
    if (w === 'this') get(c).sessions7++
    else if (w === 'prev') get(c).sessionsPrev7++
  }

  for (const g of inp.gradings || []) {
    if (inp.now - new Date(g.done_at).getTime() <= 30 * DAY) get(g.company_id).gradings30!++
  }

  for (const c of inp.certificates || []) {
    if (!byMe(c.entered_by) && inp.now - new Date(c.entered_at).getTime() <= 30 * DAY) get(c.company_id).certificates30!++
  }

  for (const p of inp.payments || []) {
    if (byMe(p.created_by) || inp.now - new Date(p.created_at).getTime() > 30 * DAY) continue
    const c = get(p.company_id)
    c.payments30!++
    if (p.mode_ref) c.paymentsWithRef30++
  }

  for (const p of inp.staff) {
    if (p.archived_at) continue
    const c = get(p.company_id)
    c.staff++
    const at = inp.lastSignIn.get(p.id)
    if (at && (!c.lastStaffLogin || at > c.lastStaffLogin)) c.lastStaffLogin = at
  }
  return out
}
