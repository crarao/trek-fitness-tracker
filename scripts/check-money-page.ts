// Checks the Money page's rules (lib/money-page.ts, ROADMAP #139) and Still due (lib/gym-report.ts). Exits with 1 on a failed check.
//   npx tsc scripts/check-money-page.ts --outDir /tmp/chk --module commonjs --target es2020 --skipLibCheck && node /tmp/chk/scripts/check-money-page.js

import { csvText, moneyCsvRows, noReference, peopleOf, periodsOf, rangeProblem, receivedSummary, searchPayments } from '../lib/money-page'
import { type HistoryReceipt } from '../lib/payment-history'
import { type PayLine } from '../lib/payments'
import { type ReportClient, type ReportMembership, membershipSection, stillDue } from '../lib/gym-report'

let failed = 0
const eq = (label: string, got: unknown, want: unknown) => {
  const ok = JSON.stringify(got) === JSON.stringify(want)
  if (!ok) failed++
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${label}${ok ? '' : `: ${JSON.stringify(got)} (want ${JSON.stringify(want)})`}`)
}

const line = (who: string, amount: number, start = '2026-12-01', end = '2027-01-01') => ({
  membership_id: `m-${who}`, profile_id: who, amount, profiles: { full_name: who },
  memberships: { plan_type: '1 Month', start_date: start, end_date: end, request_id: null, cancelled_at: null },
})
const rec = (id: string, x: Partial<HistoryReceipt>): HistoryReceipt => ({
  id, receipt_no: `DOJO/26-27/${id}`, issued_on: '2026-12-10', mode: 'upi', mode_ref: null, total: (x.lines || []).reduce((s, l) => s + l.amount, 0),
  currency: 'INR', legacy: false, share_token: 't', request_id: null, voided_at: null, void_reason: null, created_at: '2026-12-10', lines: [], ...x,
})
const december = { from: '2026-12-01', to: '2026-12-31' }
const rows = [
  rec('0001', { mode_ref: 'UPI123', lines: [line('Vedansh', 5000), line('Vedika', 1500.5)] }),          // two children, one payment
  rec('0002', { mode: 'cash', lines: [line('Meena', 1000)] }),
  rec('0003', { lines: [line('Arjun', 700, '2026-12-01', '2027-03-01')] }),                              // UPI without a reference
  rec('0004', { currency: 'AED', mode: 'card', lines: [line('Omar', 300)] }),
  rec('0005', { receipt_no: null, share_token: null, legacy: true, mode: 'not_recorded', lines: [line('Old', 2000)] }),
  rec('0006', { voided_at: '2026-12-11', lines: [line('Void', 9999)] }),
  rec('0007', { issued_on: '2027-01-01', lines: [line('Next', 400)] }),                                  // next month
]

const sum = receivedSummary(rows, december, 'INR')
eq('received per currency, never added together', sum.byCurrency, [{ currency: 'INR', amount: 10200.5 }, { currency: 'AED', amount: 300 }])
eq('siblings on one receipt = one payment; void and next month left out', sum.payments, 5)
eq('by mode', sum.byMode.map(m => [m.label, m.count, m.byCurrency[0].amount]), [['UPI', 2, 7200.5], ['Cash', 1, 1000], ['Card', 1, 300], ['Not recorded', 1, 2000]])

eq('range problems', [rangeProblem(december), rangeProblem({ from: '2026-12-31', to: '2026-12-01' }), rangeProblem({ from: '', to: '2026-12-01' })],
  ['', 'The end date is before the start date', 'Pick both dates'])

eq('people and periods', [peopleOf(rows[0]).map(p => p.name), periodsOf(rows[0], 'IN')], [['Vedansh', 'Vedika'], 'Dec'])
const found = (q: string, only = false) => searchPayments(rows.slice(0, 5), q, only).map(r => r.id)
eq('search: name', found('vedika'), ['0001'])
eq('search: reference in small letters with a space', found('upi 123'), ['0001'])
eq('search: receipt number', found('26-27/0002'), ['0002'])
eq('search: nothing', found('zzz'), [])
eq('no reference: not cash, not before receipts', [found('', true), noReference(rows[1]), noReference(rows[4])], [['0003', '0004'], false, false])

eq('csv: formula cells become text', ['=1+1', '+91', '-5', '@x', ' =1', 'Anand', ''].map(csvText), ["'=1+1", "'+91", "'-5", "'@x", "' =1", 'Anand', ''])
eq('csv rows', moneyCsvRows([rows[0], rows[4]], 'IN', 'INR').slice(1), [
  ['2026-12-10', 'Vedansh, Vedika', 'Dec', 6500.5, 'INR', 'UPI', 'UPI123', 'DOJO/26-27/0001'],
  ['2026-12-10', 'Old', 'Dec', 2000, 'INR', 'Not recorded', '', 'Before receipts'],
])

// Still due
const cl = (id: string, x: Partial<ReportClient> = {}): ReportClient => ({ id, full_name: id, created_at: '2026-01-01T05:00:00Z', archived_at: null, ...x } as ReportClient)
const mem = (id: string, who: string, price: number, start: string, end: string, x: Partial<ReportMembership> = {}): ReportMembership =>
  ({ id, profile_id: who, plan_type: '1 Month', amount_paid: price, currency: 'INR', start_date: start, end_date: end, created_at: `${start}T06:00:00Z`, ...x })
const paid = (m: string, who: string, amount: number, on: string): PayLine =>
  ({ id: `${m}${on}`, receipt_id: `${m}${on}`, membership_id: m, profile_id: who, amount, currency: 'INR', issued_on: on, plan_type: '1 Month' })
const book = {
  clients: [cl('part'), cl('ended'), cl('early'), cl('gone', { archived_at: '2026-10-01T05:00:00Z' }), cl('hold'), cl('both')],
  memberships: [
    mem('p', 'part', 4500, '2026-11-10', '2027-01-10'),
    mem('e', 'ended', 2000, '2026-10-20', '2026-11-20'),
    mem('r1', 'early', 1000, '2026-10-25', '2026-11-25'), mem('r2', 'early', 1000, '2026-12-05', '2027-01-05', { created_at: '2026-11-24T06:00:00Z' }),  // renewed before the month ended
    mem('g', 'gone', 900, '2026-08-01', '2026-09-01'),
    mem('h', 'hold', 800, '2026-10-01', '2026-11-01'),
    mem('b', 'both', 1500, '2026-10-01', '2026-11-01'), mem('x', 'both', 9000, '2026-11-01', '2026-12-01', { cancelled_at: '2026-11-02' }),
  ],
  received: [paid('p', 'part', 3000, '2026-11-10'), paid('p', 'part', 1500, '2026-12-05'), paid('e', 'ended', 2000, '2026-10-20'), paid('r1', 'early', 1000, '2026-10-25'),
    paid('r2', 'early', 1000, '2026-11-24'), paid('b', 'both', 500.25, '2026-10-01')],
  holds: { hold: [{ started_on: '2026-10-15', ended_on: null }] },
}
const at = (asOf: string) => stillDue({ asOf, today: '2026-12-27', ...book, baseCurrency: 'INR' })
eq('30 Nov: balances (a later payment does not count yet)', at('2026-11-30').balances.map(b => [b.id, b.due]), [['both', 999.75], ['part', 1500]])
eq('30 Nov: ended, not renewed (renewed early, archived, on hold and cancelled left out)', at('2026-11-30').ended.map(b => [b.id, b.amount]), [['both', 1500], ['ended', 2000]])
eq('today: the balance paid in December is gone', [at('2026-12-27').balances.map(b => b.id), at('2026-12-27').balanceTotal], [['both'], [{ currency: 'INR', amount: 999.75 }]])
const report = membershipSection({ month: '2026-11', today: '2026-12-27', ...book, baseCurrency: 'INR' })
const page = at('2026-11-30')
eq('the monthly report shows the same numbers', [report.balances, report.balanceTotal, report.overdue, report.overdueTotal], [page.balances, page.balanceTotal, page.ended, page.endedTotal])

console.log(failed ? `\n${failed} check(s) failed` : '\nAll checks passed')
process.exit(failed ? 1 : 0)
