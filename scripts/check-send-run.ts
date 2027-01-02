// Checks the shared "Send to all" run (lib/send-run.ts), with fees and siblings as the dojo home uses it.
//   npx --yes tsx scripts/check-send-run.ts
import { advance, runCurrent, runDone, runProgress, runSummary, runTotals, startRun, waLink, withoutGone } from '../lib/send-run'
import * as absences from '../lib/absences'
import { type FeeStudent, feesToCollect } from '../lib/dojo-home'

let failed = 0
const eq = (label: string, got: unknown, want: unknown) => {
  const ok = JSON.stringify(got) === JSON.stringify(want)
  if (!ok) failed++
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${label}${ok ? '' : `\n     got  ${JSON.stringify(got)}\n     want ${JSON.stringify(want)}`}`)
}

console.log('1. The run')
let r = startRun(['a', 'b', 'c'])
eq('first', [runCurrent(r), runProgress(r), runDone(r)], ['a', '1 of 3', false])
r = advance(r, 'opened')
eq('opened: the next one', [runCurrent(r), runProgress(r)], ['b', '2 of 3'])
r = advance(r, 'skipped')
eq('skipped: moves on', [runCurrent(r), runProgress(r)], ['c', '3 of 3'])
r = advance(r, 'opened')
eq('end', [runCurrent(r), runDone(r), runTotals(r)], [null, true, '2 opened, 1 skipped'])
eq("absentees' wording kept", runSummary(r), 'Done: 2 opened, 1 skipped')
eq('nobody', [runDone(startRun([])), runTotals(startRun([]))], [true, '0 opened, 0 skipped'])
eq('the absentees helpers are these', [absences.startRun === startRun, absences.advance === advance, absences.runSummary === runSummary, absences.waLink === waLink], [true, true, true, true])

console.log('2. Someone drops out during the run')
const two = advance(startRun(['a', 'b', 'c', 'd']), 'opened')
const gone = withoutGone(two, id => id !== 'b' && id !== 'a')
eq('b paid: straight to c', [runCurrent(gone), runProgress(gone)], ['c', '2 of 3'])
eq('counted as neither', runTotals(gone), '1 opened, 0 skipped')
eq('everyone left is gone: done', [runDone(withoutGone(two, () => false)), runTotals(withoutGone(two, () => false))], [true, '1 opened, 0 skipped'])
eq('nobody gone: the same run', withoutGone(two, () => true), two)

console.log('3. Fee families')
const now = new Date(2027, 0, 2)
const S = (id: string, end_date: string, guardian_phone: string | null, extra: Partial<FeeStudent> = {}): FeeStudent =>
  ({ id, full_name: id, guardian_name: null, guardian_phone, memberships: [{ plan_type: '1 Month', amount_paid: 1000, currency: 'INR', start_date: '2026-12-05', end_date }], ...extra })
const due = (students: FeeStudent[], onHold?: Set<string>) =>
  feesToCollect({ students, today: now, baseCurrency: 'INR', country: 'IN', onHold }).dueThisWeek
const arjun = S('Arjun', '2027-01-04', '+919876543210'), anaya = S('Anaya', '2027-01-05', '9876543210')
const ravi = S('Ravi', '2027-01-06', '+919876543211')
const before = due([arjun, anaya, ravi])
eq('siblings on one phone: one row with both', before.map(x => x.students.map(s => s.id)), [['Arjun', 'Anaya'], ['Ravi']])
const paid = { ...ravi, memberships: [...ravi.memberships, { ...ravi.memberships[0], start_date: '2027-01-06', end_date: '2027-02-06' }] }
const after = due([arjun, anaya, paid])
eq('a family that paid is not in the next run', after.map(x => x.key), [before[0].key])
eq('paid during the run: dropped', runCurrent(withoutGone(advance(startRun(before.map(x => x.key)), 'opened'), k => after.some(x => x.key === k))), null)
eq('on hold, archived and lapsed are not in it', due([arjun, S('Held', '2027-01-04', '+919876543212'), S('Gone', '2027-01-04', '+919876543213', { archived_at: '2026-12-30' }),
  S('Lapsed', '2026-12-30', '+919876543214')], new Set(['Held'])).map(x => x.students[0].id), ['Arjun'])

console.log(failed ? `\n${failed} FAILED` : '\nAll good')
process.exit(failed ? 1 : 0)
