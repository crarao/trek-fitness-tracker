// Checks the subscription payment helpers (lib/subscription-payments.ts). Exits with 1 on a failed check.
//   npx tsc scripts/check-subscription-payments.ts --outDir /tmp/csp --module commonjs --target es2020 --skipLibCheck && node /tmp/csp/scripts/check-subscription-payments.js

import {
  addMonths, periodEndFor, durationText, durationMonths, visiblePayments, paidUntil, nextPeriodStart,
  paymentProblem, paymentFields, paymentBanner, type SubscriptionPayment, type PaymentDraft,
} from '../lib/subscription-payments'

let failed = 0
const eq = (label: string, got: unknown, want: unknown) => {
  const ok = JSON.stringify(got) === JSON.stringify(want)
  if (!ok) failed++
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${label}${ok ? '' : `\n     got  ${JSON.stringify(got)}\n     want ${JSON.stringify(want)}`}`)
}

eq('add 1 month', addMonths('2027-01-15', 1), '2027-02-15')
eq('31 Jan + 1 month = end of Feb', addMonths('2027-01-31', 1), '2027-02-28')
eq('leap year', addMonths('2028-01-31', 1), '2028-02-29')
eq('across the year', addMonths('2026-11-10', 3), '2027-02-10')
eq('1 Jan + 3 months ends 31 Mar', periodEndFor('2027-01-01', 3), '2027-03-31')
eq('6 Dec + 1 month ends 5 Jan', periodEndFor('2026-12-06', 1), '2027-01-05')
eq('1 year', periodEndFor('2026-12-06', 12), '2027-12-05')

eq('duration 1 month', durationText('2026-12-06', '2027-01-05'), '1 month')
eq('duration 3 months', durationText('2027-01-01', '2027-03-31'), '3 months')
eq('duration 1 year', durationText('2026-12-06', '2027-12-05'), '1 year')
eq('duration 2 years', durationText('2026-12-06', '2028-12-05'), '2 years')
eq('duration odd days', durationText('2026-12-06', '2026-12-20'), '15 days')
eq('one day', durationText('2026-12-06', '2026-12-06'), '1 day')
eq('backwards = empty', durationText('2026-12-06', '2026-12-01'), '')
eq('chip match', durationMonths('2027-01-01', '2027-06-30'), 6)
eq('no chip', durationMonths('2027-01-01', '2027-02-10'), null)

const row = (over: Partial<SubscriptionPayment>): SubscriptionPayment => ({
  id: 'x', company_id: 'c', amount: 4000, currency: 'INR', paid_on: '2026-10-01', period_start: '2026-10-01',
  period_end: '2026-10-31', method: 'upi', reference: null, note: null, created_at: '2026-10-01T10:00:00Z', voided_at: null, ...over,
})
const rows = [
  row({ id: 'a' }),
  row({ id: 'b', period_start: '2026-11-01', period_end: '2027-01-31', paid_on: '2026-11-02' }),
  row({ id: 'v', period_start: '2027-02-01', period_end: '2027-12-31', voided_at: '2026-11-05T00:00:00Z' }),
]
eq('voided left out, newest first', visiblePayments(rows).map(p => p.id), ['b', 'a'])
eq('paid until ignores voided', paidUntil(rows), '2027-01-31')
eq('none paid', paidUntil([]), null)
eq('next starts the day after', nextPeriodStart(rows, '2026-12-06'), '2027-02-01')
eq('lapsed: next starts today', nextPeriodStart(rows, '2027-03-10'), '2027-03-10')
eq('no payments: today', nextPeriodStart([], '2026-12-06'), '2026-12-06')

const d: PaymentDraft = {
  amount: '4000', currency: 'INR', paid_on: '2026-12-06', period_start: '2026-12-06', period_end: '2027-01-05',
  method: 'upi', reference: '  UTR 1234  ', note: '',
}
eq('valid', paymentProblem(d), '')
eq('no amount', paymentProblem({ ...d, amount: '' }), 'Enter the amount paid.')
eq('zero amount', paymentProblem({ ...d, amount: '0' }), 'Enter the amount paid.')
eq('text amount', paymentProblem({ ...d, amount: 'abc' }), 'Enter the amount paid.')
eq('no paid date', paymentProblem({ ...d, paid_on: '' }), 'Pick the date it was paid.')
eq('no period', paymentProblem({ ...d, period_end: '' }), 'Pick the period this payment covers.')
eq('backwards period', paymentProblem({ ...d, period_end: '2026-12-01' }), 'The period ends before it starts.')
eq('fields tidied', paymentFields({ ...d, amount: '4000.555' }), {
  amount: 4000.56, currency: 'INR', paid_on: '2026-12-06', period_start: '2026-12-06', period_end: '2027-01-05',
  method: 'upi', reference: 'UTR 1234', note: null,
})

eq('banner: no payments', paymentBanner(null, '2026-12-06'), null)
eq('banner: 8 days left = none', paymentBanner('2026-12-13', '2026-12-06'), null)
eq('banner: 7 days left', paymentBanner('2026-12-12', '2026-12-06'), { kind: 'due', daysLeft: 7 })
eq('banner: last day', paymentBanner('2026-12-06', '2026-12-06'), { kind: 'due', daysLeft: 1 })
eq('banner: ended yesterday', paymentBanner('2026-12-05', '2026-12-06'), { kind: 'ended' })
eq('banner: across the year', paymentBanner('2027-01-02', '2026-12-30'), { kind: 'due', daysLeft: 4 })

if (failed) { console.log(`\n${failed} failed`); process.exit(1) }
console.log('\nall passed')
