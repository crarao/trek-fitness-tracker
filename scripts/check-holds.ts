// Checks the On hold helpers (lib/holds.ts) and the belt rule that uses them (lib/belts.ts eligibility). Exits with 1 on a failed check.
//   npx tsc scripts/check-holds.ts --outDir /tmp/chk --module commonjs --target es2020 --skipLibCheck && node /tmp/chk/scripts/check-holds.js

import {
  holdLength, totalHoldDays, holdDaysBetween, beltEligibleOn, memberStatus, onHoldOn, openHoldOf, daysLabel,
  holdStartProblem, holdEndProblem, extendDaysValue, expectedBackText, groupHolds,
} from '../lib/holds'
import { eligibility, type BeltRank } from '../lib/belts'
import { notSeen, feesToCollect } from '../lib/dojo-home'
import { monthStats } from '../lib/attendance'

let failed = 0
const eq = (label: string, got: unknown, want: unknown) => {
  const ok = JSON.stringify(got) === JSON.stringify(want)
  if (!ok) failed++
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${label}${ok ? '' : `\n     got  ${JSON.stringify(got)}\n     want ${JSON.stringify(want)}`}`)
}
const h = (started_on: string, ended_on: string | null) => ({ started_on, ended_on })

// Lengths: start day counted, end day not; open hold runs to today
eq('same-day hold = 0 days', holdLength(h('2027-01-12', '2027-01-12'), '2027-02-01'), { days: 0, label: '0 days' })
eq('31 Jan → 1 Mar 2027 = 29 days', holdLength(h('2027-01-31', '2027-03-01'), '2027-04-01').days, 29)
eq('31 Jan → 1 Mar 2028 (leap) = 30 days', holdLength(h('2028-01-31', '2028-03-01'), '2028-04-01').label, '1 month')
eq('across a year end: 20 Dec → 10 Jan = 21 days', holdLength(h('2026-12-20', '2027-01-10'), '2027-02-01').days, 21)
eq('open hold uses today', holdLength(h('2027-01-12', null), '2027-01-30'), { days: 18, label: '18 days' })
eq('12 Jan → 20 Mar = 67 days (2 months 7 days)', holdLength(h('2027-01-12', '2027-03-20'), '2027-04-01'), { days: 67, label: '2 months 7 days' })
eq('1 day', daysLabel(1), '1 day')
eq('two past holds summed', totalHoldDays([h('2026-01-01', '2026-01-11'), h('2026-03-01', '2026-03-31')], '2026-12-07'), 40)
eq('two past + open', totalHoldDays([h('2026-01-01', '2026-01-11'), h('2026-12-01', null)], '2026-12-07'), 16)

// Days inside a range
eq('hold clipped to the range', holdDaysBetween([h('2026-12-20', '2027-01-10')], '2027-01-01', '2027-02-01'), 9)
eq('hold outside the range', holdDaysBetween([h('2026-01-01', '2026-01-11')], '2026-02-01', '2026-03-01'), 0)
eq('open hold runs to `to`', holdDaysBetween([h('2027-01-20', null)], '2027-01-01', '2027-02-01'), 12)

// On hold on a day
eq('start day is on hold', onHoldOn([h('2027-01-12', '2027-01-20')], '2027-01-12'), true)
eq('back day is not', onHoldOn([h('2027-01-12', '2027-01-20')], '2027-01-20'), false)
eq('open hold, later day', onHoldOn([h('2027-01-12', null)], '2027-06-01'), true)
eq('open hold found', openHoldOf([h('2026-01-01', '2026-01-11'), h('2026-12-01', null)]), h('2026-12-01', null))

// Status: On hold wins
const future = { amount_paid: 1, start_date: '2026-12-01', end_date: '2099-01-01' }
const past = { amount_paid: 1, start_date: '2020-01-01', end_date: '2020-02-01' }
eq('on hold beats active', memberStatus(future, { id: 'x' }), 'on_hold')
eq('on hold beats expired', memberStatus(past, { id: 'x' }), 'on_hold')
eq('no hold = membership status', memberStatus(past, null), 'expired')

// Belt clock (30-day months; "3 months" = 90 days)
const s = { rank_achieved_on: '2027-01-01' }
eq('no hold: 1 Jan + 3 months = 1 Apr', beltEligibleOn(s, [], 3, '2027-01-15')?.date, '2027-04-01')
eq('hold 1 Feb → 2 Mar (29 days) → 30 Apr', beltEligibleOn(s, [h('2027-02-01', '2027-03-02')], 3, '2027-05-01'), { date: '2027-04-30', base: '2027-04-01', holdDays: 29 })
eq('open hold since 1 Feb, today 10 Feb → +9', beltEligibleOn(s, [h('2027-02-01', null)], 3, '2027-02-10')?.date, '2027-04-10')
eq('open hold, a day later → +10 (moves daily)', beltEligibleOn(s, [h('2027-02-01', null)], 3, '2027-02-11')?.date, '2027-04-11')
eq('hold started before the belt date: only after counts', beltEligibleOn(s, [h('2026-12-20', '2027-01-11')], 3, '2027-02-01'), { date: '2027-04-11', base: '2027-04-01', holdDays: 10 })
eq('hold entirely before the belt date: none', beltEligibleOn(s, [h('2026-11-01', '2026-12-01')], 3, '2027-02-01')?.holdDays, 0)
eq('hold after already eligible: no change', beltEligibleOn(s, [h('2027-05-01', '2027-06-01')], 3, '2027-07-01')?.date, '2027-04-01')
eq('hold that straddles the base date: whole hold counts', beltEligibleOn(s, [h('2027-03-25', '2027-04-14')], 3, '2027-05-01')?.date, '2027-04-21')
eq('Brown 3rd → 2nd, 6 months + 30-day hold', beltEligibleOn(s, [h('2027-03-01', '2027-03-31')], 6, '2027-08-01'), { date: '2027-07-30', base: '2027-06-30', holdDays: 30 })
eq('two holds in the gap', beltEligibleOn(s, [h('2027-01-10', '2027-01-20'), h('2027-02-10', '2027-02-15')], 3, '2027-05-01')?.holdDays, 15)
eq('no belt date → null', beltEligibleOn({ rank_achieved_on: null }, [], 3, '2027-01-01'), null)

// Exam eligibility uses the hold days
const ranks: BeltRank[] = [
  { id: 'w', rank_order: 1, belt_name: 'White', kyu: null, color_hex: '#fff', is_active: true, min_months_from_previous: null },
  { id: 'y', rank_order: 2, belt_name: 'Yellow', kyu: 8, color_hex: '#ff0', is_active: true, min_months_from_previous: 3 },
]
eq('exam 1 Apr, no hold: eligible', eligibility({ ranks, currentRankId: 'w', achievedOn: '2027-01-01', examDate: '2027-04-01' }).kind, 'eligible')
const e = eligibility({ ranks, currentRankId: 'w', achievedOn: '2027-01-01', examDate: '2027-04-01', holds: [h('2027-02-01', '2027-03-02')], today: '2027-03-15' })
eq('exam 1 Apr, 29-day hold: 29 days to go', e.kind === 'not-yet' ? e.daysToGo : e.kind, 29)
eq('exam 30 Apr, 29-day hold: eligible', eligibility({ ranks, currentRankId: 'w', achievedOn: '2027-01-01', examDate: '2027-04-30', holds: [h('2027-02-01', '2027-03-02')] }).kind, 'eligible')
eq('exam 31 Mar, no hold: 1 day to go (unchanged rule)', (() => { const x = eligibility({ ranks, currentRankId: 'w', achievedOn: '2027-01-01', examDate: '2027-03-31' }); return x.kind === 'not-yet' ? x.daysToGo : x.kind })(), 1)

// Sheet checks
eq('hold in the future refused', holdStartProblem({ from: '2027-01-02' }, '2027-01-01'), "The hold can't start in the future.")
eq('hold before joining refused', holdStartProblem({ from: '2026-01-01', joined: '2026-02-01' }, '2027-01-01'), "The hold can't start before they joined.")
eq('expected back must be after start', holdStartProblem({ from: '2027-01-01', back: '2027-01-01' }, '2027-01-01'), 'Expected back must be after the start.')
eq('good hold', holdStartProblem({ from: '2026-12-01', back: '2027-01-01', joined: '2026-01-01' }, '2026-12-07'), null)
eq('back before start refused', holdEndProblem('2026-11-30', h('2026-12-01', null), '2026-12-07'), "Back on can't be before the hold started.")
eq('back in the future refused', holdEndProblem('2026-12-08', h('2026-12-01', null), '2026-12-07'), "Back on can't be in the future.")
eq('back same day ok', holdEndProblem('2026-12-01', h('2026-12-01', null), '2026-12-07'), null)
eq('extend "67"', extendDaysValue('67'), 67)
eq('extend empty = 0', extendDaysValue(''), 0)
eq('extend "-3" refused', extendDaysValue('-3'), null)
eq('expected back overdue', expectedBackText({ expected_return_on: '2026-12-01', ended_on: null }, '2026-12-07', 'IN')?.overdue, true)
eq('grouped newest first', groupHolds([{ profile_id: 'a', started_on: '2026-01-01' }, { profile_id: 'a', started_on: '2026-06-01' }]).a.map(x => x.started_on), ['2026-06-01', '2026-01-01'])

// Lists: Not seen skips days on hold; fees skip open holds; month counts skip hold days
const stu = { id: 'a', created_at: '2026-09-01T00:00:00Z', archived_at: null, memberships: [future] }
eq('not seen: 20 days away', notSeen({ students: [stu], lastPresentByStudent: { a: '2026-11-17' }, attendanceSince: '2026-09-01', today: '2026-12-07' }).length, 1)
eq('not seen: 10 of those days on hold → not flagged', notSeen({ students: [stu], lastPresentByStudent: { a: '2026-11-17' }, attendanceSince: '2026-09-01', today: '2026-12-07', holds: { a: [h('2026-11-20', '2026-11-30')] } }).length, 0)
eq('not seen: open hold → never', notSeen({ students: [stu], lastPresentByStudent: { a: '2026-09-01' }, attendanceSince: '2026-09-01', today: '2026-12-07', holds: { a: [h('2026-12-01', null)] } }).length, 0)
const due = { ...stu, full_name: 'A', phone: null, memberships: [{ amount_paid: 100, start_date: '2026-11-10', end_date: '2026-12-10' }] }
eq('fees: due this week', feesToCollect({ students: [due], today: new Date(2026, 11, 7), baseCurrency: 'INR', country: 'IN' }).dueThisWeek.length, 1)
eq('fees: on hold skipped', feesToCollect({ students: [due], today: new Date(2026, 11, 7), baseCurrency: 'INR', country: 'IN', onHold: new Set(['a']) }).dueThisWeek.length, 0)
const mon = { profileId: 'a', homeBatch: { days: ['Mon', 'Wed', 'Fri'] }, rows: [], month: '2026-12-01', today: '2026-12-07', since: '2026-01-01' }
eq('month: 3 classes so far (Wed 2, Fri 4, Mon 7)', monthStats(mon).scheduled, 3)
eq('month: hold 1–5 Dec → only Mon 7 counts', monthStats({ ...mon, holds: [h('2026-12-01', '2026-12-06')] }).scheduled, 1)

console.log(failed ? `\n${failed} check(s) failed` : '\nAll checks passed')
if (failed) process.exit(1)
