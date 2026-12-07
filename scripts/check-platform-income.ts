// Checks the Money tab rules (lib/platform-income.ts). Exits with 1 on a failed check.
//   npx tsc scripts/check-platform-income.ts --outDir /tmp/cpi --module commonjs --target es2020 --skipLibCheck && node /tmp/cpi/scripts/check-platform-income.js

import {
  monthSlices, wholeMonths, earnedByMonth, cashByMonth, byCompanyForMonth, paidInAdvance, lastMonths, gymStatuses,
  runRate, moneyEntries,
} from '../lib/platform-income'
import type { SubscriptionPayment } from '../lib/subscription-payments'

let failed = 0
const eq = (label: string, got: unknown, want: unknown) => {
  const ok = JSON.stringify(got) === JSON.stringify(want)
  if (!ok) failed++
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${label}${ok ? '' : `\n     got  ${JSON.stringify(got)}\n     want ${JSON.stringify(want)}`}`)
}

eq('whole: 3 months from the 6th', wholeMonths('2026-12-06', '2027-03-05'), 3)
eq('whole: a year', wholeMonths('2027-01-01', '2027-12-31'), 12)
eq('not whole: 15 days', wholeMonths('2026-12-06', '2026-12-20'), null)

// Anand's example: ₹3,000 for 6 Dec – 5 Mar = Dec, Jan, Feb ₹1,000 each
eq('quarter from the 6th', monthSlices({ amount: 3000, period_start: '2026-12-06', period_end: '2027-03-05' }),
  [{ month: '2026-12', amount: 1000 }, { month: '2027-01', amount: 1000 }, { month: '2027-02', amount: 1000 }])
const year = monthSlices({ amount: 12000, period_start: '2027-01-01', period_end: '2027-12-31' })
eq('annual: 12 × 1,000', [year.length, year.every(s => s.amount === 1000)], [12, true])
// ₹10,000 / 3 = 3,333 · 3,333 · 3,334 (adds up)
eq('rounding adds up', monthSlices({ amount: 10000, period_start: '2027-01-01', period_end: '2027-03-31' }).map(s => s.amount), [3333, 3333, 3334])
eq('one month', monthSlices({ amount: 4000, period_start: '2026-12-06', period_end: '2027-01-05' }), [{ month: '2026-12', amount: 4000 }])
// 15 days across a month end, by days: 26–31 Dec (6 days) + 1–9 Jan (9 days) of ₹1,500
eq('odd period by days', monthSlices({ amount: 1500, period_start: '2026-12-26', period_end: '2027-01-09' }),
  [{ month: '2026-12', amount: 600 }, { month: '2027-01', amount: 900 }])
eq('backwards = nothing', monthSlices({ amount: 1500, period_start: '2027-01-09', period_end: '2026-12-26' }), [])

const row = (over: Partial<SubscriptionPayment>): SubscriptionPayment => ({
  id: 'x', company_id: 'g1', amount: 3000, currency: 'INR', paid_on: '2026-12-06', period_start: '2026-12-06',
  period_end: '2027-03-05', method: 'upi', reference: null, note: null, created_at: '2026-12-06T10:00:00Z', voided_at: null, ...over,
})
const rows = [
  row({ id: 'a' }),
  row({ id: 'b', company_id: 'g2', amount: 12000, paid_on: '2026-12-01', period_start: '2027-01-01', period_end: '2027-12-31' }),
  row({ id: 'c', company_id: 'g3', amount: 500, currency: 'AED', paid_on: '2026-11-10', period_start: '2026-11-10', period_end: '2026-12-09' }),
  row({ id: 'v', company_id: 'g1', amount: 99999, voided_at: '2026-12-07T00:00:00Z' }),
]
const earned = earnedByMonth(rows)
eq('earned Nov (AED only)', earned.get('2026-11'), { AED: 500 })
eq('earned Dec', earned.get('2026-12'), { INR: 1000 })
eq('earned Jan (both INR gyms)', earned.get('2027-01'), { INR: 2000 })
eq('earned Apr (annual only)', earned.get('2027-04'), { INR: 1000 })
const cash = cashByMonth(rows)
eq('cash Dec (voided left out)', cash.get('2026-12'), { INR: 15000 })
eq('cash Nov', cash.get('2026-11'), { AED: 500 })
const dec = byCompanyForMonth(rows, '2026-12')
eq('Dec per gym g1', dec.get('g1'), { earned: { INR: 1000 }, cash: { INR: 3000 } })
eq('Dec per gym g2: cash, nothing earned yet', dec.get('g2'), { earned: {}, cash: { INR: 12000 } })
eq('paid in advance on 7 Dec', paidInAdvance(rows, '2026-12-07'), { INR: 14000 })
eq('last 3 months', lastMonths('2027-01-15', 3), ['2026-11', '2026-12', '2027-01'])
eq('money entries order', moneyEntries({ AED: 500, INR: 1000 }), [{ currency: 'INR', amount: 1000 }, { currency: 'AED', amount: 500 }])

const st = gymStatuses(rows, ['g1', 'g2', 'g3', 'g4'], '2026-12-07')
eq('g1 covered to 5 Mar', [st[0].kind, st[0].paidUntil], ['covered', '2027-03-05'])
eq('g2 covered', st[1].kind, 'covered')
eq('g3 due in 3 days (7, 8, 9 Dec)', [st[2].kind, st[2].days], ['due', 3])
eq('g4 no payments', st[3].kind, 'none')
const later = gymStatuses(rows, ['g3'], '2026-12-15')
eq('g3 lapsed 6 days', [later[0].kind, later[0].days], ['lapsed', 6])

// Run-rate on 7 Dec: g1 1,000/month; g2 not started yet; g3 AED 500/month
eq('run-rate', runRate(rows, '2026-12-07'), { INR: 1000, AED: 500 })
eq('run-rate in Feb: g1 + g2', runRate(rows, '2027-02-10'), { INR: 2000 })

if (failed) { console.log(`\n${failed} failed`); process.exit(1) }
console.log('\nall passed')
