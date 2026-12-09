// Checks the plan meter rules (lib/billing-plans.ts). Exits with 1 on a failed check.
//   npx tsc scripts/check-billing-plans.ts --outDir /tmp/cbp --module commonjs --target es2020 --skipLibCheck && node /tmp/cbp/scripts/check-billing-plans.js

import {
  meterState, nextPlan, monthlyPaise, formatPaise, rupeesToPaise, stateMessage, planLine, recentSnapshots, istToday, type Plan, placesNotice } from '../lib/billing-plans'

let failed = 0
const eq = (label: string, got: unknown, want: unknown) => {
  const ok = JSON.stringify(got) === JSON.stringify(want)
  if (!ok) failed++
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${label}${ok ? '' : `\n     got  ${JSON.stringify(got)}\n     want ${JSON.stringify(want)}`}`)
}

const plans: Plan[] = [
  { id: 's', code: 'small',  name: 'Small',   max_students: 60,  price_paise: 300000, sort_order: 1, is_active: true },
  { id: 'm', code: 'medium', name: 'Medium', max_students: 120, price_paise: 399900, sort_order: 2, is_active: true },
  { id: 'l', code: 'large',  name: 'Large',  max_students: 200, price_paise: 499900, sort_order: 3, is_active: true },
]
const small = plans[0]

// Boundaries on Small (60, grace 5)
for (const [n, want] of [[0, 'normal'], [55, 'normal'], [56, 'approaching'], [60, 'approaching'], [61, 'grace'], [65, 'grace'], [66, 'over']] as const) {
  eq(`Small, ${n} billable → ${want}`, meterState(n, 60, 5), want)
}
eq('grace 0: 61 is over', meterState(61, 60, 0), 'over')
eq('grace 10: 70 still grace', meterState(70, 60, 10), 'grace')
eq('default grace is 5', meterState(66, 60), 'over')

// Next plan
eq('Small → Medium', nextPlan(plans, small)?.name, 'Medium')
eq('Large → none', nextPlan(plans, plans[2]), null)
eq('inactive Medium skipped', nextPlan([small, { ...plans[1], is_active: false }, plans[2]], small)?.name, 'Large')

// Money (paise)
eq('DSSKA: Small − ₹250 = 275000 paise', monthlyPaise(small, { discount_paise: 25000 }), 275000)
eq('discount bigger than price → 0', monthlyPaise(small, { discount_paise: 999999 }), 0)
eq('₹2,750', formatPaise(275000), '₹2,750')
eq('₹3,999', formatPaise(399900), '₹3,999')
eq('Indian grouping ₹1,23,456', formatPaise(12345600), '₹1,23,456')
eq('paise shown when not whole', formatPaise(399950), '₹3,999.50')
eq('"2,750" → 275000', rupeesToPaise('2,750'), 275000)
eq('"250.5" → 25050', rupeesToPaise('250.5'), 25050)
eq('"" → 0', rupeesToPaise(''), 0)
eq('"-5" refused', rupeesToPaise('-5'), null)

// Lines
eq('plan line', planLine(small, { discount_paise: 25000, grace_students: 5 }), 'Small plan · up to 60 (+5 grace) · ₹2,750/month')
eq('normal: no message', stateMessage('normal', { billable: 40, limit: 60, grace: 5, next: plans[1] }), null)
eq('approaching 58', stateMessage('approaching', { billable: 58, limit: 60, grace: 5, next: plans[1] }), '2 students left on your plan.')
eq('approaching 60', stateMessage('approaching', { billable: 60, limit: 60, grace: 5, next: plans[1] }), "You're at your plan limit of 60.")
eq('grace 63', stateMessage('grace', { billable: 63, limit: 60, grace: 5, next: plans[1] }), '3 over your plan, within the 5-student grace.')
eq('over 66', stateMessage('over', { billable: 66, limit: 60, grace: 5, next: plans[1] }), 'Next month may move to Medium (up to 120).')

// Snapshots window + IST date
const snaps = ['2026-11-01', '2026-11-08', '2026-12-07', '2026-12-08'].map(d => ({ snapshot_date: d }))
eq('30 days to 7 Dec, oldest first', recentSnapshots(snaps, '2026-12-07', 30).map(s => s.snapshot_date), ['2026-11-08', '2026-12-07'])
eq('IST date: 18:35 UTC = next day 00:05 IST', istToday(new Date('2026-12-07T18:35:00Z')), '2026-12-08')
eq('IST date: 18:00 UTC = same day', istToday(new Date('2026-12-07T18:00:00Z')), '2026-12-07')

// Owner home: near the client limit (places)
eq('places 54 of 60: nothing', placesNotice(54, 60), null)
eq('places 55 of 60: near', placesNotice(55, 60), { level: 'near', text: '55 of 60 places used. Contact CoachBoard for more.' })
eq('places 59 of 60: near', placesNotice(59, 60)?.level, 'near')
eq('places 60 of 60: full', placesNotice(60, 60), { level: 'full', text: 'All 60 places used. Contact CoachBoard to add more students.' })
eq('places 62 of 60: full', placesNotice(62, 60)?.level, 'full')
eq('places, members wording', placesNotice(50, 50, 'members')?.text, 'All 50 places used. Contact CoachBoard to add more members.')
eq('no limit: nothing', placesNotice(10, null), null)

console.log(failed ? `\n${failed} check(s) failed` : '\nAll checks passed')
if (failed) process.exit(1)
