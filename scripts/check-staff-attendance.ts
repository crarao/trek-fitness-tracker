// Checks the staff attendance rules (lib/staff-attendance.ts). Exits with 1 on a failed check.
//   npx tsc scripts/check-staff-attendance.ts --outDir /tmp/chk --module commonjs --target es2020 --skipLibCheck && node /tmp/chk/scripts/check-staff-attendance.js

import {
  distanceMeters, locationStatus, shiftsOn, isLate, dayStatus, monthSummary, schoolVisits, parseLocation, localNow,
  pickShift, dayKind, localToIso, timeToMinutes, minutesLabel, weekdayOf, weekdaysText, shiftProblem, toCsv, locationChip, isAway, awayDay, withBranches, branchPlaceFor, mapLinkUrl, needsResolving,
  type StaffShift, type StaffAttendanceRow, type WorkPlace,
} from '../lib/staff-attendance'

let failed = 0
const eq = (label: string, got: unknown, want: unknown) => {
  const ok = JSON.stringify(got) === JSON.stringify(want)
  if (!ok) failed++
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${label}${ok ? '' : `\n     got  ${JSON.stringify(got)}\n     want ${JSON.stringify(want)}`}`)
}

const C = 'co1', P = 'p1'
const shift = (id: string, weekdays: number[], start: string, end: string, extra: Partial<StaffShift> = {}): StaffShift => ({
  id, company_id: C, profile_id: P, place_id: null, label: null, weekdays, start_time: start, end_time: end,
  valid_from: '2026-01-01', valid_to: null, ...extra,
})
let n = 0
const row = (work_date: string, extra: Partial<StaffAttendanceRow> = {}): StaffAttendanceRow => ({
  id: 'r' + (++n), company_id: C, profile_id: P, work_date, shift_id: null, place_id: null, status: 'present',
  check_in_at: work_date + 'T01:00:00Z', check_out_at: null, in_distance_m: null, in_accuracy_m: null,
  location_status: 'verified', source: 'self', marked_by: P, corrected_by: null, corrected_at: null, correction_note: null,
  ...extra,
})
const place = (id: string, extra: Partial<WorkPlace> = {}): WorkPlace => ({
  id, company_id: C, name: id, kind: 'school', branch_id: null, address: null, lat: 17.4, lng: 78.3, radius_m: 150, is_active: true, ...extra,
})

// --- Time helpers
eq('weekday of Sun 20 Dec 2026 = 7', weekdayOf('2026-12-20'), 7)
eq('weekday of Mon 21 Dec 2026 = 1', weekdayOf('2026-12-21'), 1)
eq('06:30:00 → 390', timeToMinutes('06:30:00'), 390)
eq('17:00 → "5 pm"', minutesLabel(1020), '5 pm')
eq('6:04 am label', minutesLabel(364), '6:04 am')
eq('Mon–Sat text', weekdaysText([6, 1, 2, 3, 4, 5]), 'Mon–Sat')
eq('Tue, Thu text', weekdaysText([4, 2]), 'Tue, Thu')
eq('IST local time of 00:34 UTC = 6:04 am same day', localNow('IN', new Date('2026-12-21T00:34:00Z')), { date: '2026-12-21', minutes: 364 })
eq('IST date rolls over at 18:30 UTC', localNow('IN', new Date('2026-12-20T18:45:00Z')).date, '2026-12-21')

eq('6:10 am IST on 21 Dec = 00:40 UTC', localToIso('IN', '2026-12-21', 370), '2026-12-21T00:40:00.000Z')
eq('round trip New York', localNow('US', new Date(localToIso('US', '2026-07-04', 545))), { date: '2026-07-04', minutes: 545 })

// --- Late (grace 10)
const morning = shift('m', [1, 2, 3, 4, 5, 6], '06:00', '11:00')
eq('9 min late, grace 10 = on time', isLate(morning, 6 * 60 + 9, 10), false)
eq('10 min late, grace 10 = on time', isLate(morning, 6 * 60 + 10, 10), false)
eq('11 min late, grace 10 = Late', isLate(morning, 6 * 60 + 11, 10), true)
eq('12 min late = Late; 8 min = Present', [isLate(morning, 372, 10), isLate(morning, 368, 10)], [true, false])
eq('no shift = never late', isLate(null, 900, 10), false)

// --- Location
const school = place('school1')                          // 17.4, 78.3
const near = { lat: 17.4 + 80 / 111320, lng: 78.3 }      // ~80 m north
const far = { lat: 17.4 + 400 / 111320, lng: 78.3 }      // ~400 m north
eq('distance ~80 m', Math.abs(distanceMeters(17.4, 78.3, near.lat, near.lng) - 80) <= 1, true)
eq('school 80 m away = verified', locationStatus(school, near).status, 'verified')
const farRes = locationStatus(school, far)
eq('school 400 m away = far, ~400 m', [farRes.status, Math.abs((farRes.distance ?? 0) - 400) <= 1], ['far', true])
eq('no reading = no_location', locationStatus(school, null), { status: 'no_location', distance: null })
eq('place with no location set = no_location', locationStatus(place('x', { lat: null, lng: null }), near).status, 'no_location')
eq('chip: far 2,000 m', locationChip({ location_status: 'far', in_distance_m: 420 }), { text: '⚠️ 420 m away', tone: 'amber' })
eq('chip: 2 km', locationChip({ location_status: 'far', in_distance_m: 2000 })?.text, '⚠️ 2 km away')
eq('chip: place without location', locationChip({ location_status: 'no_location', in_distance_m: null }, { lat: null })?.text, 'No location set')
eq('parse "17.44, 78.35"', parseLocation('17.44, 78.35'), { lat: 17.44, lng: 78.35 })
eq('parse maps @ link', parseLocation('https://www.google.com/maps/place/X/@17.4412,78.3511,17z'), { lat: 17.4412, lng: 78.3511 })
eq('parse maps !3d!4d link', parseLocation('https://maps.google.com/x/data=!3d17.5!4d78.4'), { lat: 17.5, lng: 78.4 })
eq('parse ?q= link', parseLocation('https://maps.google.com/?q=17.1,78.2'), { lat: 17.1, lng: 78.2 })
eq('parse junk = null', parseLocation('Kokapet main road'), null)

// --- Two shifts in a day, morning checked in, evening missed
const evening = shift('e', [1, 2, 3, 4, 5, 6], '17:00', '22:00')
const shifts2 = [evening, morning]
const mon = '2026-12-21'
const todays = shiftsOn(shifts2, P, mon)
eq('shifts on Monday, earliest first', todays.map(s => s.id), ['m', 'e'])
eq('no shifts on Sunday', shiftsOn(shifts2, P, '2026-12-20').length, 0)
const mRow = row(mon, { shift_id: 'm' })
eq('at 6 pm: morning present, evening not in yet',
  dayStatus(todays, [mRow], { date: mon, minutes: 18 * 60 }, mon).map(l => l.state), ['present', 'not_in'])
eq('at 10 pm: evening Absent',
  dayStatus(todays, [mRow], { date: mon, minutes: 22 * 60 }, mon).map(l => l.state), ['present', 'absent'])
eq('at 5 am: both Upcoming', dayStatus(todays, [], { date: mon, minutes: 300 }, mon).map(l => l.state), ['upcoming', 'upcoming'])
eq('day kind = present (one day, not two)', dayKind(todays, [mRow], { date: mon, minutes: 23 * 60 }, mon), 'present')
eq('pickShift at 6:05 → morning', pickShift(todays, new Set(), 365)?.id, 'm')
eq('pickShift after morning check-in → evening', pickShift(todays, new Set(['m']), 700)?.id, 'e')
eq('pickShift with both done → null', pickShift(todays, new Set(['m', 'e']), 700), null)
eq('day leave covers both shifts', dayStatus(todays, [row(mon, { status: 'leave_paid' })], { date: '2026-12-22', minutes: 0 }, mon).map(l => l.state), ['leave_paid', 'leave_paid'])
eq('check-in with no shift listed after', dayStatus([], [row('2026-12-20')], { date: mon, minutes: 0 }, '2026-12-20').map(l => [l.shift, l.state]), [[null, 'present']])

// --- Month: Mon–Sat pattern, December 2026 (31 days: 4 Sundays → 27 working days)
const dec = '2026-12-01'
const rowsDec = [
  row('2026-12-01', { shift_id: 'm' }),
  row('2026-12-01', { shift_id: 'e' }),                       // two shifts, one day
  row('2026-12-02', { shift_id: 'm', status: 'late' }),
  row('2026-12-03', { shift_id: 'm', status: 'half_day' }),
  row('2026-12-04', { status: 'leave_paid' }),
  row('2026-12-05', { status: 'leave_unpaid' }),
  row('2026-12-06', { place_id: 'x' }),                       // a Sunday: extra
  row('2026-12-07', { shift_id: 'e' }),                       // morning missed, evening in = present
]
const nowDec = { date: '2026-12-08', minutes: 23 * 60 }      // Tue 8 Dec, night: 8 Dec has no row = absent
const sum = monthSummary(shifts2, rowsDec, P, dec, nowDec)
eq('Dec: 27 scheduled days, 7 so far', [sum.scheduledDays, sum.scheduledSoFar], [27, 7])
eq('Dec: present 5 (incl. Sunday extra), late 1, half 1', [sum.present, sum.late, sum.halfDays, sum.extra], [5, 1, 1, 1])
eq('Dec: leave paid 1, unpaid 1, absent 1 (8 Dec)', [sum.leavePaid, sum.leaveUnpaid, sum.absent], [1, 1, 1])
const sumMorning = monthSummary(shifts2, rowsDec, P, dec, { date: '2026-12-08', minutes: 12 * 60 })
eq('8 Dec at noon (evening still to come) = not absent yet', sumMorning.absent, 0)

// --- A shift ending mid-month (valid_to)
const ended = shift('old', [1, 2, 3, 4, 5, 6, 7], '06:00', '07:00', { valid_to: '2026-12-10' })
const sumEnded = monthSummary([ended], [], P, dec, { date: '2026-12-31', minutes: 23 * 60 })
eq('shift ending 10 Dec: 10 scheduled days, all absent', [sumEnded.scheduledDays, sumEnded.absent], [10, 10])
const starts = shift('new', [1, 2, 3, 4, 5, 6, 7], '06:00', '07:00', { valid_from: '2026-12-11' })
eq('old shift to 10 Dec + new from 11 Dec = 31 scheduled days', monthSummary([ended, starts], [], P, dec, { date: '2026-12-31', minutes: 23 * 60 }).scheduledDays, 31)

// --- School visits: Tue / Thu shift at the school, one Thursday missed
const tt = shift('school', [2, 4], '15:00', '16:00', { place_id: 'school1' })
const visits = [
  row('2026-12-01', { shift_id: 'school', place_id: 'school1' }),   // Tue
  row('2026-12-03', { shift_id: 'school', place_id: 'school1', location_status: 'far', in_distance_m: 2000 }), // Thu
  row('2026-12-08', { shift_id: 'school', place_id: 'school1' }),   // Tue
  // Thu 10 Dec missed
]
const rep = schoolVisits([school, place('branch1', { kind: 'branch' })], [tt], visits, dec, { date: '2026-12-11', minutes: 9 * 60 })
eq('one school in the report', rep.length, 1)
eq('3 visits, 4 expected (1, 3, 8, 10 Dec)', [rep[0].visits.length, rep[0].expected.map(e => e.date)], [3, ['2026-12-01', '2026-12-03', '2026-12-08', '2026-12-10']])
eq('missed Thursday 10 Dec', rep[0].missed.map(m => m.date), ['2026-12-10'])
const repToday = schoolVisits([school], [tt], visits, dec, { date: '2026-12-10', minutes: 15 * 60 + 30 })
eq('Thursday 10 Dec during the shift = not missed yet', repToday[0].missed.length, 0)

// --- Away from place
eq('far check-in = away', isAway(row('2026-12-01', { location_status: 'far', in_distance_m: 2000 })), true)
eq('far + late = away', isAway(row('2026-12-01', { status: 'late', location_status: 'far' })), true)
eq('verified = not away', isAway(row('2026-12-01', { location_status: 'verified' })), false)
eq('no location = not away', isAway(row('2026-12-01', { location_status: 'no_location' })), false)
eq('owner marked = not away', isAway(row('2026-12-01', { location_status: 'owner_marked', source: 'owner' })), false)
eq('leave row = not away', isAway(row('2026-12-01', { status: 'leave_paid', location_status: 'far' })), false)
eq('two shifts, evening away = day away', awayDay([row('2026-12-01', { shift_id: 'm', location_status: 'verified' }), row('2026-12-01', { shift_id: 'e', location_status: 'far' })]), true)
const rowsAway = [
  row('2026-12-01', { shift_id: 'm', location_status: 'far' }),
  row('2026-12-01', { shift_id: 'e', location_status: 'far' }),   // two away shifts, one day
  row('2026-12-02', { shift_id: 'm', location_status: 'verified' }),
  row('2026-12-03', { shift_id: 'm', status: 'late', location_status: 'far' }),
]
const sumAway = monthSummary(shifts2, rowsAway, P, dec, { date: '2026-12-03', minutes: 23 * 60 })
eq('month: 2 away days (two away shifts on 1 Dec count once), 3 present', [sumAway.away, sumAway.present], [2, 3])
eq('month without away rows = 0 away', sum.away, 0)

// --- A branch's place follows its branch
const bp = (id: string, extra: Partial<WorkPlace> = {}): WorkPlace => ({ id, company_id: 'c', name: 'Old name', kind: 'branch', branch_id: 'b1', address: null, lat: 17, lng: 78, radius_m: 150, is_active: true, ...extra })
const followed = withBranches([bp('p1'), bp('p2', { kind: 'school', branch_id: null, name: 'School A' }), bp('p3', { branch_id: 'b2' })],
  [{ id: 'b1', name: 'Kokapet', is_archived: false }, { id: 'b2', name: 'Gachibowli', is_archived: true }])
eq('branch renamed: place takes the new name', followed[0].name, 'Kokapet')
eq('branch place stays on, location kept', [followed[0].is_active, followed[0].lat], [true, 17])
eq('school untouched', [followed[1].name, followed[1].is_active], ['School A', true])
eq('archived branch: place off, flagged', [followed[2].name, followed[2].is_active, followed[2].branch_archived], ['Gachibowli', false, true])
eq('branch restored: place back on', withBranches([bp('p3', { branch_id: 'b2' })], [{ id: 'b2', name: 'Gachibowli', is_archived: false }])[0].is_active, true)
eq('place turned off by hand stays off with an active branch', withBranches([bp('p1', { is_active: false })], [{ id: 'b1', name: 'Kokapet', is_archived: false }])[0].is_active, false)
eq('branches not readable: places as stored', withBranches([bp('p1')], null)[0].name, 'Old name')
eq('branch missing from the list: place as stored', withBranches([bp('p1', { branch_id: 'zz' })], [{ id: 'b1', name: 'Kokapet', is_archived: false }])[0].name, 'Old name')

const linked = [bp('p2', { kind: 'school', branch_id: 'b1' }), { ...bp('p5'), created_at: '2026-12-21' }, { ...bp('p4'), created_at: '2026-12-20' }]
eq('branch editor: finds the branch place (oldest), not a school', branchPlaceFor(linked, 'b1')?.id, 'p4')
eq('branch editor: no place yet', branchPlaceFor(linked, 'b9'), undefined)

// --- Google Maps share links (followed by the server)
eq('share link needs the server', needsResolving('https://maps.app.goo.gl/Fp8y2GkpJ7Z5NiyR9?g_st=aw'), true)
eq('share link inside shared text', needsResolving('Sairam towers https://maps.app.goo.gl/Fp8y2GkpJ7Z5NiyR9'), true)
eq('link with numbers needs nothing', needsResolving('https://www.google.com/maps/@17.44,78.35,17z'), false)
eq('other sites never fetched', [mapLinkUrl('https://evil.example/maps'), mapLinkUrl('https://goo.gl/abc'), mapLinkUrl('https://www.google.com/search?q=x')], [null, null, null])
eq('dropped pin link: numbers in the address', parseLocation('https://www.google.com/maps/search/17.4412,+78.3561?entry=tts'), { lat: 17.4412, lng: 78.3561 })
eq('named place link: no numbers', parseLocation('https://www.google.com/maps/place/Sri+Sairam+Towers,+Hafeezpet,+Hyderabad,+Telangana+500049/data=!4m2!3m1!1s0x3bcb9242fbfb0c9b:0xbc61e88d2df5412c'), null)
eq('maps.google.com allowed', mapLinkUrl('http://maps.google.com/?q=Sairam')?.toString(), 'https://maps.google.com/?q=Sairam')

// --- Forms and CSV
eq('shift form: no days', shiftProblem({ weekdays: [], start: '06:00', end: '11:00' }), 'Pick at least one day')
eq('shift form: end before start', shiftProblem({ weekdays: [1], start: '11:00', end: '06:00' }), 'The end must be after the start')
eq('shift form: ok', shiftProblem({ weekdays: [1], start: '06:00', end: '11:00' }), null)
eq('csv quotes commas and quotes', toCsv([['a', 'b,c', 'say "hi"'], [1, null, '']]), 'a,"b,c","say ""hi"""\n1,,')

console.log(failed ? `\n${failed} check(s) failed` : '\nAll staff attendance checks passed')
process.exit(failed ? 1 : 0)
