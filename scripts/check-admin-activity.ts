// Checks the Super Admin activity helpers (lib/admin-activity.ts, ROADMAP #129). Exits with 1 on a failed check.
//   npx tsc scripts/check-admin-activity.ts --outDir /tmp/chk --module commonjs --target es2020 --skipLibCheck && node /tmp/chk/scripts/check-admin-activity.js

import { activityFlag, flagLabel, trend, billable, countUsage, istDate } from '../lib/admin-activity'
import { healthFor } from '../lib/platform-usage'

let failed = 0
const eq = (label: string, got: unknown, want: unknown) => {
  const ok = JSON.stringify(got) === JSON.stringify(want)
  if (!ok) failed++
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${label}: ${JSON.stringify(got)}${ok ? '' : ` (want ${JSON.stringify(want)})`}`)
}

// Flag: green ≤ 3 days, amber 4–10, red over 10 or never
eq('never active', [activityFlag(null), flagLabel(null)], ['red', 'No activity yet'])
eq('today', [activityFlag(0), flagLabel(0)], ['green', 'Active today'])
eq('1 day ago', [activityFlag(1), flagLabel(1)], ['green', '1 day ago'])
eq('exactly 3 days ago', [activityFlag(3), flagLabel(3)], ['green', '3 days ago'])
eq('exactly 4 days ago', [activityFlag(4), flagLabel(4)], ['amber', '4 days ago'])
eq('exactly 10 days ago', [activityFlag(10), flagLabel(10)], ['amber', '10 days ago'])
eq('exactly 11 days ago', [activityFlag(11), flagLabel(11)], ['red', '11 days ago'])
eq('dashboard health follows the flag', [healthFor(3), healthFor(4), healthFor(11), healthFor(null)], ['active', 'quiet', 'dormant', 'dormant'])

// Trend
eq('trend up', trend(12, 8), '↑ 12 vs 8')
eq('trend down', trend(3, 9), '↓ 3 vs 9')
eq('trend same', trend(5, 5), '= 5')
eq('trend 0 → something', trend(4, 0), 'new 4')
eq('trend both 0', trend(0, 0), '= 0')

// Billable = active + on hold (archived not counted)
eq('billable without holds', billable(46, 0), 46)
eq('billable with holds', billable(46, 2), 48)

// Counting: today = 11 Dec 2026, 10:00 IST
const now = new Date('2026-12-11T04:30:00Z').getTime()
eq('IST date just after midnight IST', istDate('2026-12-10T19:00:00Z'), '2026-12-11')
const counts = countUsage({
  now,
  companyOf: new Map([['c1', 'gym'], ['c2', 'gym'], ['s1', 'dojo']]),
  superAdmins: new Set(['admin']),
  staff: [
    { id: 'o1', company_id: 'dojo', archived_at: null },
    { id: 'k1', company_id: 'dojo', archived_at: null },
    { id: 'k2', company_id: 'dojo', archived_at: '2026-11-01T00:00:00Z' }, // turned off: not counted
    { id: 'o2', company_id: 'gym', archived_at: null },
  ],
  lastSignIn: new Map([['o1', '2026-12-09T05:00:00Z'], ['k1', '2026-12-10T05:00:00Z'], ['k2', '2026-12-11T05:00:00Z']]),
  attendance: [
    // batch A today: 3 present + 1 untapped = one class, 3 marks
    { company_id: 'dojo', batch_id: 'A', class_date: '2026-12-11', present: true, marked_by: 'k1' },
    { company_id: 'dojo', batch_id: 'A', class_date: '2026-12-11', present: true, marked_by: 'k1' },
    { company_id: 'dojo', batch_id: 'A', class_date: '2026-12-11', present: true, marked_by: 'k1' },
    { company_id: 'dojo', batch_id: 'A', class_date: '2026-12-11', present: false, marked_by: 'k1' },
    // batch B 6 days ago (still this week)
    { company_id: 'dojo', batch_id: 'B', class_date: '2026-12-05', present: true, marked_by: 'o1' },
    // batch A 8 days ago (previous week)
    { company_id: 'dojo', batch_id: 'A', class_date: '2026-12-03', present: true, marked_by: 'k1' },
    // marked by super admin: left out
    { company_id: 'dojo', batch_id: 'C', class_date: '2026-12-10', present: true, marked_by: 'admin' },
    // 14 days ago: in neither week
    { company_id: 'dojo', batch_id: 'A', class_date: '2026-11-27', present: true, marked_by: 'k1' },
  ],
  batchClasses: [
    { company_id: 'dojo', batch_id: 'A', class_date: '2026-12-11', logged_at: '2026-12-11T03:00:00Z', logged_by: 'k1' }, // same class as the marks
    { company_id: 'dojo', batch_id: 'D', class_date: '2026-12-02', logged_at: '2026-12-02T12:00:00Z', logged_by: 'o1' },  // previous week, nobody came
    { company_id: 'dojo', batch_id: 'E', class_date: '2026-12-10', logged_at: null, logged_by: null },                    // unlock-only row
  ],
  sessions: [
    { client_id: 'c1', logged_by: 'o2', created_at: '2026-12-11T02:00:00Z' },
    { client_id: 'c2', logged_by: null, created_at: '2026-12-08T10:00:00Z' },
    { client_id: 'c1', logged_by: 'o2', created_at: '2026-12-01T10:00:00Z' },
    { client_id: 'c1', logged_by: 'admin', created_at: '2026-12-10T10:00:00Z' },
  ],
  gradings: [
    { company_id: 'dojo', done_at: '2026-12-01T10:00:00Z' },
    { company_id: 'dojo', done_at: '2026-12-01T10:00:00Z' },
    { company_id: 'dojo', done_at: '2026-10-20T10:00:00Z' }, // over 30 days
  ],
  certificates: [
    { company_id: 'dojo', entered_at: '2026-12-10T10:00:00Z', entered_by: 'o1' },
    { company_id: 'dojo', entered_at: '2026-12-10T11:00:00Z', entered_by: 'admin' },  // super admin: left out
    { company_id: 'dojo', entered_at: '2026-11-01T10:00:00Z', entered_by: 'o1' },     // over 30 days
  ],
})
eq('dojo classes this week / previous', [counts.dojo.classes7, counts.dojo.classesPrev7], [2, 2])
eq('dojo present marks this week', counts.dojo.marks7, 4)
eq('dojo gradings in 30 days', counts.dojo.gradings30, 2)
eq('dojo certificates in 30 days', counts.dojo.certificates30, 1)
eq('dojo staff (turned-off left out) + last staff login', [counts.dojo.staff, counts.dojo.lastStaffLogin], [2, '2026-12-10T05:00:00Z'])
eq('gym sessions this week / previous', [counts.gym.sessions7, counts.gym.sessionsPrev7], [2, 1])
eq('gym staff, never signed in', [counts.gym.staff, counts.gym.lastStaffLogin], [1, null])
eq('grading tables missing → null', countUsage({
  now, companyOf: new Map(), superAdmins: new Set(), staff: [{ id: 'x', company_id: 'g', archived_at: null }],
  lastSignIn: new Map(), attendance: [], batchClasses: [], sessions: [], gradings: null, certificates: null,
}).g.gradings30, null)

const pay = (created_at: string, created_by: string, mode_ref: string | null) => ({ company_id: 'g', created_at, created_by, mode_ref })
const paid = countUsage({
  now, companyOf: new Map(), superAdmins: new Set(['admin']), staff: [{ id: 'o', company_id: 'g', archived_at: null }], lastSignIn: new Map(),
  attendance: [], batchClasses: [], sessions: [], gradings: null, certificates: null,
  payments: [pay('2026-12-10T05:00:00Z', 'o', 'UPI1'), pay('2026-11-20T05:00:00Z', 'o', null), pay('2026-10-01T05:00:00Z', 'o', 'OLD'), pay('2026-12-10T05:00:00Z', 'admin', 'X')],
}).g
eq('payments in 30 days, with a reference (older and super admin left out)', [paid.payments30, paid.paymentsWithRef30], [2, 1])

console.log(failed ? `\n${failed} check(s) failed` : '\nAll checks passed')
process.exit(failed ? 1 : 0)
