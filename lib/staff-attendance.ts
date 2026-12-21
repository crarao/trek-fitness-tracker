// Staff attendance (20 Dec, ROADMAP #137; SQL supabase/migrations/20261220100000_staff_attendance.sql).
// Coaches / senseis / managers check themselves in on their phone at a place (a branch, a school or another place);
// the owner sees who came, marks leave / half days and corrects. Absent is NEVER stored: a scheduled shift with no
// row once it has ended is Absent. Late = check-in more than the company's grace minutes after the shift starts
// (counted, never deducted). The location status and Late are decided on the server (/api/staff-attendance).
// Times are the company's local time (TIME_ZONE by country, same table as lib/ai-plan-limit.ts).
// Check: scripts/check-staff-attendance.ts

import type { Country } from './locale'

export type PlaceKind = 'branch' | 'school' | 'other'
export type WorkPlace = {
  id: string
  company_id: string
  name: string
  kind: PlaceKind
  branch_id: string | null
  address: string | null
  lat: number | null
  lng: number | null
  radius_m: number
  is_active: boolean
  created_at?: string
  branch_archived?: boolean   // in memory only (withBranches): its branch is archived, so the place counts as off
}
export type StaffShift = {
  id: string
  company_id: string
  profile_id: string
  place_id: string | null
  label: string | null
  weekdays: number[]          // 1 = Mon … 7 = Sun
  start_time: string          // 'HH:MM' or 'HH:MM:SS'
  end_time: string
  valid_from: string          // YYYY-MM-DD
  valid_to: string | null     // null = ongoing
  created_at?: string
}
export type AttendanceStatus = 'present' | 'late' | 'half_day' | 'leave_paid' | 'leave_unpaid'
export type LocationStatus = 'verified' | 'far' | 'no_location' | 'owner_marked'
export type StaffAttendanceRow = {
  id: string
  company_id: string
  profile_id: string
  work_date: string
  shift_id: string | null
  place_id: string | null
  status: AttendanceStatus
  check_in_at: string | null
  check_out_at: string | null
  in_distance_m: number | null
  in_accuracy_m: number | null
  location_status: LocationStatus | null
  source: 'self' | 'owner'
  marked_by: string | null
  corrected_by: string | null
  corrected_at: string | null
  correction_note: string | null
  original_status?: string | null
  original_check_in_at?: string | null
  original_place_id?: string | null
  created_at?: string
}

export const PLACE_COLUMNS = '*'

// A branch's place follows its branch: the branch's current name, and off while the branch is archived
// (restoring the branch brings it back). Worked out on read, nothing is written. Places of other kinds, and
// branch places whose branch can't be read, are left as they are.
export type BranchLite = { id: string; name: string | null; is_archived: boolean | null }
export function withBranches<T extends WorkPlace>(places: T[], branches: BranchLite[] | null | undefined): T[] {
  if (!branches?.length) return places
  const byId = new Map(branches.map(b => [b.id, b]))
  return places.map(p => {
    const b = p.kind === 'branch' && p.branch_id ? byId.get(p.branch_id) : undefined
    if (!b) return p
    const archived = !!b.is_archived
    return { ...p, name: (b.name || '').trim() || p.name, is_active: p.is_active && !archived, branch_archived: archived }
  })
}
export const SHIFT_COLUMNS = '*'
export const ATTENDANCE_COLUMNS = '*'
export const DEFAULT_RADIUS_M = 150
export const DEFAULT_GRACE_MIN = 10
export const NOTE_MAX = 200
export const WEEKDAY_LABELS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']   // index + 1 = weekday number

// Is staff attendance on for this company? (super admin switch; missing column = off)
/** A branch's check-in place (kind 'branch', linked by branch_id); the oldest if there are several. */
export function branchPlaceFor<T extends Pick<WorkPlace, 'kind' | 'branch_id'> & { created_at?: string | null }>(places: T[], branchId: string): T | undefined {
  return places
    .filter(p => p.kind === 'branch' && p.branch_id === branchId)
    .sort((a, b) => String(a.created_at ?? '').localeCompare(String(b.created_at ?? '')))[0]
}

export function staffAttendanceOn(company: { staff_attendance_enabled?: boolean | null } | null | undefined): boolean {
  return !!company?.staff_attendance_enabled
}
export function graceMinutes(company: { staff_late_grace_min?: number | null } | null | undefined): number {
  const g = company?.staff_late_grace_min
  return typeof g === 'number' && g >= 0 ? g : DEFAULT_GRACE_MIN
}

// ---- Time ----

export const TIME_ZONE: Record<Country, string> = { IN: 'Asia/Kolkata', AE: 'Asia/Dubai', US: 'America/New_York', CA: 'America/Toronto' }

// The company's local date and minutes since midnight at a moment
export function localNow(country: Country, at: Date = new Date()): { date: string; minutes: number } {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: TIME_ZONE[country] || TIME_ZONE.IN, year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(at)
  const get = (t: string) => parts.find(p => p.type === t)?.value || '00'
  return { date: `${get('year')}-${get('month')}-${get('day')}`, minutes: Number(get('hour')) * 60 + Number(get('minute')) }
}

// '06:30' / '06:30:00' → 390
export function timeToMinutes(t: string | null | undefined): number | null {
  const m = /^(\d{1,2}):(\d{2})/.exec(t || '')
  if (!m) return null
  const h = Number(m[1]), min = Number(m[2])
  if (h > 23 || min > 59) return null
  return h * 60 + min
}

// 390 → "6:30 am"; 1020 → "5 pm"
export function minutesLabel(mins: number | null | undefined): string {
  if (mins == null) return ''
  const h = Math.floor(mins / 60) % 24, m = mins % 60
  const ap = h < 12 ? 'am' : 'pm'
  const h12 = h % 12 === 0 ? 12 : h % 12
  return m ? `${h12}:${String(m).padStart(2, '0')} ${ap}` : `${h12} ${ap}`
}
export function shiftTimeText(s: Pick<StaffShift, 'start_time' | 'end_time'>): string {
  return `${minutesLabel(timeToMinutes(s.start_time))}–${minutesLabel(timeToMinutes(s.end_time))}`
}
// A check-in time as the company's local clock ("6:04 am")
export function clockText(iso: string | null | undefined, country: Country): string {
  if (!iso) return ''
  return minutesLabel(localNow(country, new Date(iso)).minutes)
}

// 1 = Mon … 7 = Sun for a YYYY-MM-DD date
export function weekdayOf(dateIso: string): number {
  const [y, m, d] = dateIso.split('-').map(Number)
  const day = new Date(Date.UTC(y, m - 1, d)).getUTCDay()
  return day === 0 ? 7 : day
}
export function addDays(dateIso: string, n: number): string {
  const [y, m, d] = dateIso.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10)
}
export function monthDays(monthIso: string): string[] {
  const [y, m] = monthIso.split('-').map(Number)
  const n = new Date(Date.UTC(y, m, 0)).getUTCDate()
  return Array.from({ length: n }, (_, i) => `${y}-${String(m).padStart(2, '0')}-${String(i + 1).padStart(2, '0')}`)
}
export function weekdaysText(days: number[]): string {
  const s = [...new Set(days)].sort((a, b) => a - b)
  if (s.length === 7) return 'Every day'
  if (s.join() === '1,2,3,4,5,6') return 'Mon–Sat'
  if (s.join() === '1,2,3,4,5') return 'Mon–Fri'
  return s.map(d => WEEKDAY_LABELS[d - 1]).join(', ')
}

// ---- Shifts ----

export function shiftActiveOn(s: StaffShift, dateIso: string): boolean {
  return s.valid_from <= dateIso && (!s.valid_to || s.valid_to >= dateIso) && s.weekdays.includes(weekdayOf(dateIso))
}
// A person's shifts on a day, earliest first
export function shiftsOn(shifts: StaffShift[], profileId: string, dateIso: string): StaffShift[] {
  return shifts
    .filter(s => s.profile_id === profileId && shiftActiveOn(s, dateIso))
    .sort((a, b) => (timeToMinutes(a.start_time) ?? 0) - (timeToMinutes(b.start_time) ?? 0))
}
// Late: checked in MORE than grace minutes after the start (grace 10: 10 min late = on time, 11 = Late)
export function isLate(shift: Pick<StaffShift, 'start_time'> | null | undefined, checkInMinutes: number, grace: number): boolean {
  const start = timeToMinutes(shift?.start_time)
  if (start == null) return false
  return checkInMinutes > start + grace
}
// The shift a check-in now most likely belongs to: the first one not yet checked in whose end hasn't passed,
// else the last one not checked in; null when every shift today is done (or there are none)
export function pickShift(todays: StaffShift[], doneShiftIds: Set<string>, nowMinutes: number): StaffShift | null {
  const open = todays.filter(s => !doneShiftIds.has(s.id))
  if (!open.length) return null
  return open.find(s => (timeToMinutes(s.end_time) ?? 0) > nowMinutes) || open[open.length - 1]
}

// ---- Location ----

export function distanceMeters(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const R = 6371000
  const rad = (x: number) => (x * Math.PI) / 180
  const dLat = rad(lat2 - lat1), dLng = rad(lng2 - lng1)
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * Math.sin(dLng / 2) ** 2
  return Math.round(2 * R * Math.asin(Math.min(1, Math.sqrt(a))))
}
export type Reading = { lat: number; lng: number; accuracy?: number | null } | null | undefined
export function validReading(r: unknown): r is { lat: number; lng: number; accuracy?: number | null } {
  if (!r || typeof r !== 'object') return false
  const o = r as Record<string, unknown>
  return typeof o.lat === 'number' && typeof o.lng === 'number' && Number.isFinite(o.lat) && Number.isFinite(o.lng)
    && Math.abs(o.lat) <= 90 && Math.abs(o.lng) <= 180
}
// verified (within the place's radius) / far / no_location (no reading, or the place has no location set)
export function locationStatus(
  place: Pick<WorkPlace, 'lat' | 'lng' | 'radius_m'> | null | undefined, reading: Reading,
): { status: 'verified' | 'far' | 'no_location'; distance: number | null } {
  if (!validReading(reading)) return { status: 'no_location', distance: null }
  if (!place || place.lat == null || place.lng == null) return { status: 'no_location', distance: null }
  const distance = distanceMeters(place.lat, place.lng, reading.lat, reading.lng)
  return { status: distance <= (place.radius_m || DEFAULT_RADIUS_M) ? 'verified' : 'far', distance }
}
// "12.97, 77.59", or a Google Maps link with @lat,lng / q=lat,lng / !3dlat!4dlng
export function parseLocation(text: string): { lat: number; lng: number } | null {
  const t = (text || '').trim()
  if (!t) return null
  const tries = [
    /!3d(-?\d+(?:\.\d+)?)!4d(-?\d+(?:\.\d+)?)/,
    /@(-?\d+(?:\.\d+)?),\s*(-?\d+(?:\.\d+)?)/,
    /[?&](?:q|query|ll|destination)=(-?\d+(?:\.\d+)?)(?:,|%2C)(?:\s|\+|%20)*(-?\d+(?:\.\d+)?)/i,
    /\/maps\/(?:search|place|dir)\/(-?\d+\.\d+)(?:,|%2C)(?:\s|\+|%20)*(-?\d+\.\d+)/i,   // a dropped pin's share link
    /^(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)$/,
  ]
  for (const re of tries) {
    const m = re.exec(t)
    if (m) {
      const lat = Number(m[1]), lng = Number(m[2])
      if (Math.abs(lat) <= 90 && Math.abs(lng) <= 180) return { lat, lng }
    }
  }
  return null
}

// Google Maps share links ("https://maps.app.goo.gl/Fp8y…", what the phone's Share button gives) hold no
// coordinates: the server follows their redirects (/api/resolve-map-link) and reads the numbers from the final
// address. A dropped pin's link ends at /maps/search/17.44,+78.35 (numbers); a named place's link doesn't, and its
// page only shows the viewer's own area, so it is never read. Only Google Maps hosts are ever fetched.
const MAP_HOSTS = ['maps.app.goo.gl', 'goo.gl', 'maps.google.com', 'www.google.com', 'google.com', 'www.google.co.in', 'google.co.in']
export function mapLinkUrl(text: string): URL | null {
  const m = /https?:\/\/\S+/i.exec((text || '').trim())
  if (!m) return null
  try {
    const u = new URL(m[0])
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return null
    if (!MAP_HOSTS.includes(u.hostname.toLowerCase())) return null
    if (u.hostname.toLowerCase() === 'goo.gl' && !u.pathname.startsWith('/maps')) return null
    if (/(^|\.)google\.(com|co\.in)$/i.test(u.hostname) && u.hostname !== 'maps.google.com' && !u.pathname.startsWith('/maps')) return null
    u.protocol = 'https:'
    return u
  } catch { return null }
}
/** A link that needs the server to follow it (a share link, or a Maps link with no numbers in it). */
export function needsResolving(text: string): boolean {
  return !parseLocation(text) && !!mapLinkUrl(text)
}
// The chip text for a row ("✅ Verified", "⚠️ 420 m away", "No location", "Owner marked")
export function locationChip(row: Pick<StaffAttendanceRow, 'location_status' | 'in_distance_m'>, place?: Pick<WorkPlace, 'lat'> | null):
  { text: string; tone: 'green' | 'amber' | 'gray' | 'blue' } | null {
  switch (row.location_status) {
    case 'verified': return { text: '✅ Verified', tone: 'green' }
    case 'far': return { text: `⚠️ ${distanceText(row.in_distance_m)} away`, tone: 'amber' }
    case 'no_location': return { text: place && place.lat == null ? 'No location set' : 'No location', tone: 'gray' }
    case 'owner_marked': return { text: 'Owner marked', tone: 'blue' }
    default: return null
  }
}
export function distanceText(m: number | null | undefined): string {
  if (m == null) return ''
  if (m >= 10000) return `${Math.round(m / 1000)} km`
  if (m >= 1000) return `${(m / 1000).toFixed(1).replace(/\.0$/, '')} km`
  return `${m.toLocaleString('en-IN')} m`
}

// ---- Day and month ----

export const STATUS_TEXT: Record<AttendanceStatus | 'absent' | 'upcoming' | 'not_in', string> = {
  present: 'Present', late: 'Late', half_day: 'Half day', leave_paid: 'Leave (paid)', leave_unpaid: 'Leave (unpaid)',
  absent: 'Absent', upcoming: 'Upcoming', not_in: 'Not in yet',
}
export const isPresentStatus = (s: string) => s === 'present' || s === 'late' || s === 'half_day'
export const isLeaveStatus = (s: string) => s === 'leave_paid' || s === 'leave_unpaid'
// Away from place: a check-in (Present / Late / Half day) whose location reading was outside the place's radius.
// No location, owner marked and leave are never "away".
export const isAway = (r: Pick<StaffAttendanceRow, 'status' | 'location_status'>) => isPresentStatus(r.status) && r.location_status === 'far'
// Did any check-in that day happen away from its place?
export const awayDay = (dayRows: Pick<StaffAttendanceRow, 'status' | 'location_status'>[]) => dayRows.some(isAway)

export type ShiftState = AttendanceStatus | 'absent' | 'upcoming' | 'not_in'
export type DayLine = { shift: StaffShift | null; row: StaffAttendanceRow | null; state: ShiftState }

// One person, one day. Each shift: its row's status; no row = Absent once the shift ended, Not in yet while it
// runs, Upcoming before it starts. Rows that match no shift that day come after (checked in without a shift).
// now = the company's local date + minutes (localNow).
export function dayStatus(shiftsToday: StaffShift[], rows: StaffAttendanceRow[], now: { date: string; minutes: number }, dateIso: string): DayLine[] {
  const used = new Set<string>()
  const lines: DayLine[] = shiftsToday.map(s => {
    const row = rows.find(r => r.shift_id === s.id) || null
    if (row) { used.add(row.id); return { shift: s, row, state: row.status } }
    // Leave for the whole day (marked with no shift) covers every shift
    const dayLeave = rows.find(r => !r.shift_id && isLeaveStatus(r.status))
    if (dayLeave) { used.add(dayLeave.id); return { shift: s, row: dayLeave, state: dayLeave.status } }
    const end = timeToMinutes(s.end_time) ?? 0, start = timeToMinutes(s.start_time) ?? 0
    let state: ShiftState
    if (dateIso < now.date || (dateIso === now.date && now.minutes >= end)) state = 'absent'
    else if (dateIso === now.date && now.minutes >= start) state = 'not_in'
    else state = 'upcoming'
    return { shift: s, row: null, state }
  })
  for (const r of rows) if (!used.has(r.id)) lines.push({ shift: null, row: r, state: r.status })
  return lines
}

export type MonthSummary = {
  scheduledDays: number      // days in the month with at least one shift (the whole month)
  scheduledSoFar: number     // of those, days up to today
  present: number            // days with a check-in (Present, Late or Half day), incl. days without a shift
  late: number               // days with a Late check-in
  halfDays: number           // days the owner set to Half day
  leavePaid: number
  leaveUnpaid: number
  absent: number             // scheduled days that have ended with no row at all
  extra: number              // present on a day with no shift
  away: number               // present days with at least one check-in away from its place (isAway)
}

// One person's month. A day with 2 shifts counts as ONE scheduled day: present if any shift was checked in
// (half day only when the owner set it, never inferred). Leave on a day with no check-in = a leave day.
// Absent = a scheduled day, ended (before today, or today after its last shift), with no row at all.
export function monthSummary(shifts: StaffShift[], rows: StaffAttendanceRow[], profileId: string, monthIso: string, now: { date: string; minutes: number }): MonthSummary {
  const out: MonthSummary = { scheduledDays: 0, scheduledSoFar: 0, present: 0, late: 0, halfDays: 0, leavePaid: 0, leaveUnpaid: 0, absent: 0, extra: 0, away: 0 }
  const mine = rows.filter(r => r.profile_id === profileId)
  for (const day of monthDays(monthIso)) {
    const todays = shiftsOn(shifts, profileId, day)
    const dayRows = mine.filter(r => r.work_date === day)
    const kind = dayKind(todays, dayRows, now, day)
    if (todays.length) {
      out.scheduledDays++
      if (day <= now.date) out.scheduledSoFar++
    }
    if (kind === 'present' || kind === 'late' || kind === 'half_day') {
      out.present++
      if (kind === 'late' || dayRows.some(r => r.status === 'late')) out.late++
      if (dayRows.some(r => r.status === 'half_day')) out.halfDays++
      if (!todays.length) out.extra++
      if (awayDay(dayRows)) out.away++
    } else if (kind === 'leave_paid') out.leavePaid++
    else if (kind === 'leave_unpaid') out.leaveUnpaid++
    else if (kind === 'absent') out.absent++
  }
  return out
}

// The day's colour on the calendar: present / late / half_day / leave_paid / leave_unpaid / absent / upcoming / none
export type DayKind = AttendanceStatus | 'absent' | 'upcoming' | 'none'
export function dayKind(todays: StaffShift[], dayRows: StaffAttendanceRow[], now: { date: string; minutes: number }, day: string): DayKind {
  const present = dayRows.filter(r => isPresentStatus(r.status))
  if (present.length) {
    if (present.some(r => r.status === 'half_day')) return 'half_day'
    if (present.some(r => r.status === 'late')) return 'late'
    return 'present'
  }
  const leave = dayRows.find(r => isLeaveStatus(r.status))
  if (leave) return leave.status
  if (!todays.length) return 'none'
  const lastEnd = Math.max(...todays.map(s => timeToMinutes(s.end_time) ?? 0))
  if (day < now.date || (day === now.date && now.minutes >= lastEnd)) return 'absent'
  return 'upcoming'
}

// ---- School visits ----

export type SchoolVisit = { date: string; profileId: string; row: StaffAttendanceRow }
export type SchoolReport = {
  place: WorkPlace
  visits: SchoolVisit[]
  expected: { date: string; profileId: string; shiftId: string }[]   // scheduled visits up to today
  missed: { date: string; profileId: string; shiftId: string }[]     // scheduled, ended, nobody of that person there
}
// Per school: visits this month (a check-in there: Present / Late / Half day), the visits its shifts expected
// (shifts whose default place is the school, up to now) and the ones missed (that person has no check-in at the
// school that day, and the shift has ended).
export function schoolVisits(places: WorkPlace[], shifts: StaffShift[], rows: StaffAttendanceRow[], monthIso: string, now: { date: string; minutes: number }): SchoolReport[] {
  const schools = places.filter(p => p.kind === 'school')
  return schools.map(place => {
    const visits = rows
      .filter(r => r.place_id === place.id && isPresentStatus(r.status))
      .map(r => ({ date: r.work_date, profileId: r.profile_id, row: r }))
      .sort((a, b) => a.date.localeCompare(b.date) || (a.row.check_in_at || '').localeCompare(b.row.check_in_at || ''))
    const expected: SchoolReport['expected'] = []
    const missed: SchoolReport['missed'] = []
    for (const s of shifts.filter(x => x.place_id === place.id)) {
      for (const day of monthDays(monthIso)) {
        if (day > now.date || !shiftActiveOn(s, day)) continue
        const ended = day < now.date || now.minutes >= (timeToMinutes(s.end_time) ?? 0)
        const item = { date: day, profileId: s.profile_id, shiftId: s.id }
        expected.push(item)
        const went = rows.some(r => r.profile_id === s.profile_id && r.work_date === day && isPresentStatus(r.status)
          && (r.place_id === place.id || r.shift_id === s.id))
        const onLeave = rows.some(r => r.profile_id === s.profile_id && r.work_date === day && isLeaveStatus(r.status))
        if (ended && !went && !onLeave) missed.push(item)
      }
    }
    expected.sort((a, b) => a.date.localeCompare(b.date))
    missed.sort((a, b) => a.date.localeCompare(b.date))
    return { place, visits, expected, missed }
  })
}

// ---- CSV ----

export function toCsv(rows: (string | number | null | undefined)[][]): string {
  return rows.map(r => r.map(v => {
    const s = v == null ? '' : String(v)
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
  }).join(',')).join('\n')
}
export function downloadCsv(name: string, csv: string) {
  const blob = new Blob(['\ufeff' + csv], { type: 'text/csv;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = name
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

// Problems with a shift form, or null
export function shiftProblem(f: { weekdays: number[]; start: string; end: string }): string | null {
  if (!f.weekdays.length) return 'Pick at least one day'
  const s = timeToMinutes(f.start), e = timeToMinutes(f.end)
  if (s == null || e == null) return 'Set a start and an end time'
  if (e <= s) return 'The end must be after the start'
  return null
}

// The company's local date + minutes as a UTC timestamp (owner marks "present at 6:10 am")
function offsetMinutes(timeZone: string, at: Date): number {
  const name = new Intl.DateTimeFormat('en-US', { timeZone, timeZoneName: 'longOffset' })
    .formatToParts(at).find(p => p.type === 'timeZoneName')?.value || ''
  const m = /GMT([+-])(\d{2}):?(\d{2})?/.exec(name)
  if (!m) return 0
  return (m[1] === '-' ? -1 : 1) * (Number(m[2]) * 60 + Number(m[3] || 0))
}
export function localToIso(country: Country, dateIso: string, minutes: number): string {
  const [y, mo, d] = dateIso.split('-').map(Number)
  const guess = Date.UTC(y, mo - 1, d, 0, minutes)
  const tz = TIME_ZONE[country] || TIME_ZONE.IN
  return new Date(guess - offsetMinutes(tz, new Date(guess)) * 60000).toISOString()
}
