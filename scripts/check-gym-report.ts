// Checks the gym monthly report numbers (lib/gym-report.ts). Exits with 1 on a failed check.
//   npx tsc scripts/check-gym-report.ts --outDir /tmp/chk --module commonjs --target es2020 --skipLibCheck && node /tmp/chk/scripts/check-gym-report.js

import {
  buildGymReport, membershipSection, monthRange, prevMonth, asOfDay, istDate, exerciseKey, bestWeights, isProgressing,
  tileChange, capped, usableSnapshot, activeOn, type ReportClient, type ReportSession, type ReportLog,
} from '../lib/gym-report'

let failed = 0
const eq = (label: string, got: unknown, want: unknown) => {
  const ok = JSON.stringify(got) === JSON.stringify(want)
  if (!ok) failed++
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${label}${ok ? '' : `\n     got  ${JSON.stringify(got)}\n     want ${JSON.stringify(want)}`}`)
}

// Dates
eq('Feb 2028 range (leap)', monthRange('2028-02'), { from: '2028-02-01', to: '2028-02-29' })
eq('prev of Jan', prevMonth('2027-01'), '2026-12')
eq('asOf past month = month end', asOfDay('2026-11', '2026-12-08'), '2026-11-30')
eq('asOf current month = today', asOfDay('2026-12', '2026-12-08'), '2026-12-08')
eq('IST date: 31 Oct 20:00 UTC = 1 Nov in India', istDate('2026-10-31T20:00:00Z'), '2026-11-01')

// Exercise names
eq('"Bench Press" = "bench press "', exerciseKey('Bench Press'), exerciseKey('bench press '))
const log = (client_id: string, session_date: string, exercise_name: string, kg: number | null): ReportLog =>
  ({ client_id, session_date, exercise_name, set_details: [{ kg, reps: 8 }] })
eq('best weight per exercise', bestWeights([log('a', '2026-11-02', 'Squat', 60), log('a', '2026-11-09', 'squat ', 70), log('a', '2026-11-09', 'Plank', null)]), { squat: 70 })
eq('progressing: one exercise up', isProgressing({ squat: 70, bench: 40 }, { squat: 65, bench: 40 }), true)
eq('not progressing: flat', isProgressing({ squat: 70 }, { squat: 70 }), false)
eq('not progressing: only new exercises', isProgressing({ row: 30 }, { squat: 70 }), false)

// A gym: 2 coaches, 5 PT clients; report for November, today 8 Dec
const C1 = 'coach-1', C2 = 'coach-2', OWNER = 'owner'
const staff = [
  { id: C1, full_name: 'Ravi', role: 'coach', archived_at: null },
  { id: C2, full_name: 'Sam', role: 'coach', archived_at: null },
  { id: OWNER, full_name: 'Anand', role: 'company_admin', archived_at: null },
]
const cl = (id: string, extra: Partial<ReportClient> = {}): ReportClient =>
  ({ id, full_name: id.toUpperCase(), created_at: '2026-09-01T05:00:00Z', archived_at: null, primary_coach_id: C1, ...extra })
const clients = [
  cl('a'), cl('b'), cl('c', { primary_coach_id: C2 }),
  cl('d', { created_at: '2026-11-10T05:00:00Z' }),                       // new in Nov
  cl('e', { archived_at: '2026-11-20T05:00:00Z' }),                       // dropped in Nov
  cl('past', { created_at: '2026-12-01T05:00:00Z', archived_at: '2026-12-01T05:00:00Z', left_on: '2026-06-30' }), // past member: ignored
]
const s = (client_id: string, session_date: string, logged_by: string | null = C1): ReportSession => ({ client_id, session_date, logged_by })
const sessions = [
  // a: 4 sessions in Nov, squat up → progressing, regular
  s('a', '2026-11-03'), s('a', '2026-11-10'), s('a', '2026-11-17'), s('a', '2026-11-24'), s('a', '2026-10-20'),
  // b: 4 sessions in Nov, flat weights → stalled (flat); last 15 days before 30 Nov → at risk
  s('b', '2026-11-02'), s('b', '2026-11-05'), s('b', '2026-11-10'), s('b', '2026-11-15'), s('b', '2026-10-15'),
  // c: 1 session in Nov by the client themselves, 13 days before month end → not at risk
  s('c', '2026-11-17', 'c'),
  // d: none (joined 10 Nov, 20 days before month end) → at risk, "no sessions yet"
  // e: dropped
  s('e', '2026-11-04', OWNER),
]
const logs = [
  log('a', '2026-10-20', 'Squat', 60), log('a', '2026-11-24', 'squat', 65),
  log('b', '2026-10-15', 'Bench Press', 40), log('b', '2026-11-15', 'bench press ', 40),
]
const r = buildGymReport({ month: '2026-11', today: '2026-12-08', clients, sessions, logs, staff, holds: null })
eq('active PT at month end (a b c d)', r.tiles.activePt, 4)
eq('new / dropped', [r.tiles.newPt, r.tiles.droppedPt], [1, 1])
eq('sessions in Nov', r.tiles.sessions, 10)
eq('regular 2 of 4 = 50%', [r.tiles.regularCount, r.tiles.regularBase, r.tiles.regularPct], [2, 4, 50])
eq('progressing = a', r.tiles.progressing, 1)
eq('at risk: d (no sessions) then b (15 days)', r.atRisk.map(x => [x.id, x.lastSession, x.days]), [['d', null, 20], ['b', '2026-11-15', 15]])
eq('stalled: b, flat', r.stalled.map(x => [x.id, x.reason]), [['b', 'flat']])
eq('coach table (owner too), client-logged apart', r.coaches?.map(c => [c.name, c.sessions, c.clients]), [['Ravi', 8, 2], ['Anand', 1, 1], ['Sam', 0, 0]])
eq('client logged', r.clientLogged, 1)
eq('low logging: Sam (avg 4)', [r.avgPerCoach, r.lowLogging?.map(x => x.name)], [4, ['Sam']])

// 13 vs 15 days, live month
const live = buildGymReport({ month: '2026-12', today: '2026-12-20', clients: [cl('x'), cl('y')], sessions: [s('x', '2026-12-07'), s('y', '2026-12-05')], logs: [], staff, holds: null })
eq('13 days → not at risk, 15 days → at risk', live.atRisk.map(x => x.id), ['y'])
const live14 = buildGymReport({ month: '2026-12', today: '2026-12-21', clients: [cl('x')], sessions: [s('x', '2026-12-07')], logs: [], staff, holds: null })
eq('exactly 14 days → at risk', live14.atRisk.map(x => x.id), ['x'])
eq('earlier last session used', buildGymReport({ month: '2026-12', today: '2026-12-08', clients: [cl('x')], sessions: [], earlierLast: { x: '2026-09-30' }, logs: [], staff }).atRisk[0].lastSession, '2026-09-30')
eq('on hold: not at risk, not in the regular base', buildGymReport({ month: '2026-12', today: '2026-12-20', clients: [cl('x')], sessions: [], logs: [], staff, holds: { x: [{ started_on: '2026-12-01', ended_on: null }] } }).atRisk.length, 0)

// One coach → low logging hidden; solo coach company → no table
eq('one coach: low logging hidden', buildGymReport({ month: '2026-11', today: '2026-12-08', clients, sessions, logs, staff: [staff[0]] }).lowLogging, null)
eq('solo coach: no coach table', buildGymReport({ month: '2026-11', today: '2026-12-08', clients, sessions, logs, staff, soloCoach: true }).coaches, null)
eq('past member ignored', activeOn(clients[5], '2026-12-05'), false)

// Changes vs last month
const before = { ...r, tiles: { ...r.tiles, sessions: 12, activePt: 4, progressing: 0 } }
eq('▼ sessions', tileChange(r, before, 'sessions'), { arrow: '▼', text: '2 vs last month', up: false })
eq('– active', tileChange(r, before, 'activePt')?.arrow, '–')
eq('▲ progressing', tileChange(r, before, 'progressing')?.arrow, '▲')
eq('no previous report', tileChange(r, null, 'sessions'), null)
eq('cap 10 + more', [capped(Array.from({ length: 13 }, (_, i) => i)).rows.length, capped(Array.from({ length: 13 }, (_, i) => i)).more], [10, 3])
eq('snapshot usable', [usableSnapshot(r), usableSnapshot({ version: 0, tiles: {} }), usableSnapshot(null)], [true, false, false])

// Membership section (live)
const ms = membershipSection({
  month: '2026-11', today: '2026-12-08', baseCurrency: 'INR', holds: null,
  // Money received comes from payments (Payments v1), not from the memberships below
  received: [
    { id: '1', receipt_id: 'r1', membership_id: 'm1', profile_id: 'a', amount: 2000, currency: 'INR', issued_on: '2026-11-05', plan_type: '1 Month' },
    { id: '2', receipt_id: 'r1', membership_id: 'm2', profile_id: 'e', amount: 1000, currency: 'INR', issued_on: '2026-11-05', plan_type: '1 Month' }, // archived later: counted
    { id: '3', receipt_id: 'r2', membership_id: 'm3', profile_id: 'c', amount: 30000, currency: 'AED', issued_on: '2026-11-30', plan_type: '1 Year' },
    { id: '4', receipt_id: 'r3', membership_id: 'm1', profile_id: 'a', amount: 1000, currency: 'INR', issued_on: '2026-12-01', plan_type: '1 Month' }, // next month
  ],
  clients: [cl('a'), cl('b'), cl('c'), cl('e', { archived_at: '2026-11-20T05:00:00Z' })],
  memberships: [
    { profile_id: 'a', plan_type: '1 Month', amount_paid: 3000, start_date: '2026-11-05', end_date: '2026-12-04' }, // renewal due
    { profile_id: 'b', plan_type: '3 Months', amount_paid: 8000, start_date: '2026-08-01', end_date: '2026-10-31' }, // overdue
    { profile_id: 'c', plan_type: '1 Year', amount_paid: 30000, start_date: '2026-11-20', end_date: '2027-11-19', currency: 'AED' },
    { profile_id: 'e', plan_type: '1 Month', amount_paid: 3000, start_date: '2026-10-01', end_date: '2026-10-31' }, // dropped: ignored
  ],
})
eq('collected per currency', ms.collected, [{ currency: 'INR', amount: 3000 }, { currency: 'AED', amount: 30000 }])
eq('payments counted per receipt', ms.collectedCount, 2)
eq('overdue', ms.overdue.map(o => [o.id, o.amount]), [['b', 8000]])
eq('renewals due', ms.renewals.map(o => [o.id, o.endDate]), [['a', '2026-12-04']])

if (failed) { console.log(`\n${failed} check(s) failed`); process.exit(1) }
console.log('\nAll gym report checks passed')
