// Prints the payment rules (lib/payments.ts, #139) for sample inputs. Fails (exit 1) on a wrong answer.
//   npx tsc scripts/check-payments.ts --outDir /tmp/cpay --module commonjs --target es2020 --skipLibCheck && node /tmp/cpay/scripts/check-payments.js
import {
  type PayDraft, type PayLine, type FeePeriod, balancesOf, defaultMode, isRefusal, monthSpan, paidByPeriod, parseAmount, payLines, payModes,
  paymentPayload, paymentProblem, periodLabel, receivedIn,
} from '../lib/payments'
import { type HistoryLine, type HistoryReceipt, amountFor, cancellableLines, sortHistory } from '../lib/payment-history'
import { formatMoneyExact } from '../lib/currency'

let failed = 0
const eq = (label: string, got: unknown, want: unknown) => {
  const ok = JSON.stringify(got) === JSON.stringify(want)
  if (!ok) failed++
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${label} → ${JSON.stringify(got)}${ok ? '' : ` (expected ${JSON.stringify(want)})`}`)
}

eq('amounts in paise', ['1500', ' 1500.5 ', '', '0'].map(parseAmount), [150000, 150050, 0, 0])
eq('refused amounts', ['-1', '1.234', '1e3', 'abc', '123456789'].map(parseAmount), [null, null, null, null, null])
eq('paise shown only when there are any', [formatMoneyExact(1500, 'INR'), formatMoneyExact(1500.5, 'INR')], ['₹1,500', '₹1,500.50'])

const raw = (id: string, amount: number, on: string, extra: object = {}) => ({
  id, receipt_id: `r${id}`, membership_id: 'm1', profile_id: 'p1', amount,
  fee_receipts: { issued_on: on, currency: 'INR', voided_at: null, ...extra }, memberships: { plan_type: '3 Months' },
})
const lines: PayLine[] = payLines([
  raw('1', 3000, '2026-12-31'), raw('2', 0.1, '2027-01-01'), raw('3', 0.2, '2027-01-31'),
  raw('4', 999, '2027-01-10', { voided_at: '2027-01-11' }), raw('5', 50, '2027-01-05', { currency: 'AED' }),
])
eq('void receipts never count', lines.map(l => l.id), ['1', '2', '3', '5'])
const jan = receivedIn(lines, '2027-01-01', '2027-01-31', 'INR')
eq('received: both end days, per currency, no rounding drift', [jan.byCurrency, jan.payments], [[{ currency: 'INR', amount: 0.3 }, { currency: 'AED', amount: 50 }], 3])
eq('month', monthSpan('2027-01-15'), { from: '2027-01-01', to: '2027-01-31' })
eq('month before, across the year; February', [monthSpan('2027-01-31', 1), monthSpan('2027-03-31', 1).to], [{ from: '2026-12-01', to: '2026-12-31' }, '2027-02-28'])

const period = (id: string, price: number, start = '2027-01-01', extra: Partial<FeePeriod> = {}): FeePeriod =>
  ({ id, plan_type: '3 Months', amount_paid: price, start_date: start, end_date: '2027-04-01', ...extra })
const paid = paidByPeriod([{ ...lines[0], amount: 3000 }, { ...lines[0], id: 'x', membership_id: 'm2', amount: 4500 }])
eq('part-paid, fully paid, not paid, free, cancelled, amount hidden', balancesOf([
  period('m1', 4500), period('m2', 4500), period('m3', 900, '2026-10-01'), period('m4', 0), period('m5', 700, '2027-01-01', { cancelled_at: 'x' }),
  period('m6', null as unknown as number)], paid).map(b => [b.period.id, b.paid, b.due]), [['m3', 0, 900], ['m1', 3000, 1500]])
eq('payments not loaded: nothing claimed', balancesOf([period('m1', 4500)], null), [])
eq('period names', [periodLabel('2027-01-01', '2027-04-01', 'IN'), periodLabel('2027-01-01', '2027-02-01', 'IN'), periodLabel('2026-12-15', '2027-03-15', 'IN')],
  ['Jan–Mar', 'Jan', 'Dec 2026–Mar 2027'])

const today = '2027-01-04'
const newLine = { profile_id: 'p1', plan_type: '3 Months', start_date: '2027-01-01', end_date: '2027-04-01', price: '4500', paying: '4500' }
const draft = (over: Partial<PayDraft> = {}, line: object = {}): PayDraft =>
  ({ lines: [{ ...newLine, ...line }], currency: 'INR', paidOn: today, mode: 'upi', ref: '', ...over })
eq('full UPI payment without a reference: no warning', paymentProblem(draft(), today), '')
eq('problems', [
  paymentProblem(draft({}, { paying: '4501' }), today), paymentProblem(draft({ paidOn: '2027-01-05' }), today), paymentProblem(draft({ mode: '' }), today),
  paymentProblem(draft({}, { price: '', paying: '' }), today), paymentProblem(draft({ lines: [] }), today),
  paymentProblem(draft({ lines: [{ membership_id: 'm1', due: 1500, paying: '0' }] }), today),
  paymentProblem(draft({ lines: [{ membership_id: 'm1', due: 1500, paying: '1500.01' }] }), today)],
['Paying now is more than what is due', 'Paid on can’t be in the future', 'Pick how it was paid', 'Enter the amount (0 if there is no fee)',
  'Pick who this payment is for', 'Enter the amount paid now', 'Paying now is more than what is due'])
eq('not paid yet: no mode or date needed, none sent', [paymentProblem(draft({ mode: '', paidOn: '' }, { paying: '0' }), today), paymentPayload('id', draft({}, { paying: '0' }))],
  ['', { request_id: 'id', lines: [{ profile_id: 'p1', plan_type: '3 Months', start_date: '2027-01-01', end_date: '2027-04-01', price: '4500', paying: '0', currency: 'INR' }] }])
eq('balance + cash: the reference is not sent', paymentPayload('id', draft({ mode: 'cash', ref: 'ABC', lines: [{ membership_id: 'm1', due: 1500, paying: '1500.50' }] })),
  { request_id: 'id', paid_on: today, mode: 'cash', lines: [{ membership_id: 'm1', paying: '1500.50' }] })
eq('mode: India UPI; elsewhere the last one, else none', [defaultMode('IN', 'cash'), defaultMode('AE', 'card'), defaultMode('US', null)], ['upi', 'card', ''])
eq('UPI is offered in India only, and never remembered elsewhere', [payModes('IN').map(m => m.value), payModes('AE').map(m => m.value), defaultMode('AE', 'upi')], [['upi', 'cash', 'card', 'bank', 'other'], ['cash', 'card', 'bank', 'other'], ''])
eq('refused vs no answer', [{ code: 'P0001' }, { code: 'PGRST301' }, { code: '' }, {}, null].map(isRefusal), [true, true, false, false, false])

// Void: the same rule as void_receipt() in the database
const hl = (id: string, over: Partial<HistoryLine> = {}, m: object = {}): HistoryLine => ({ membership_id: id, profile_id: 'p1', amount: 1000, profiles: null,
  memberships: { plan_type: '1 Month', start_date: '2027-01-01', end_date: '2027-02-01', request_id: 'req', cancelled_at: null, ...m }, ...over })
const hr = (over: Partial<HistoryReceipt> = {}): HistoryReceipt => ({ id: 'r', receipt_no: 'X/26-27/0001', issued_on: '2027-01-04', mode: 'upi', mode_ref: null, total: 2000,
  currency: 'INR', legacy: false, share_token: 't', request_id: 'req', voided_at: null, void_reason: null, created_at: '2027-01-04T10:00:00Z', lines: [hl('m1'), hl('m2', { profile_id: 'p2' })], ...over })
const ids = (r: HistoryReceipt, paid: string[] = []) => cancellableLines(r, new Set(paid)).map(l => l.membership_id)
eq('also cancel: periods this receipt created; not with another payment on them', [ids(hr()), ids(hr(), ['m2'])], [['m1', 'm2'], ['m1']])
eq('also cancel: not a period it only paid a balance on, nor one already cancelled', ids(hr({ lines: [hl('m1', {}, { request_id: 'older' }), hl('m2', {}, { cancelled_at: 'x' })] })), [])
eq('also cancel: a fee from before receipts', ids(hr({ legacy: true, request_id: null, lines: [hl('m1', {}, { request_id: null })] })), ['m1'])
eq('also cancel: no request id on either is not a match', ids(hr({ request_id: null, lines: [hl('m1', {}, { request_id: null })] })), [])
eq('history: this person’s part, newest first', [amountFor(hr(), 'p2'), sortHistory([hr({ id: 'a' }), hr({ id: 'b', created_at: '2027-01-04T11:00:00Z' }), hr({ id: 'c', issued_on: '2027-01-05' })]).map(x => x.id)], [1000, ['c', 'b', 'a']])

if (failed) { console.log(`\n${failed} check(s) failed`); process.exit(1) }
console.log('\nAll payment checks passed')
