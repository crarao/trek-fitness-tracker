// Prints the leads rules (ROADMAP #52) for a few sample leads, to read the results.
// No test framework needed (uses the TypeScript compiler already in devDependencies):
//   npx tsc scripts/check-leads.ts --outDir /tmp/cl --module commonjs --target es2020 --skipLibCheck && node /tmp/cl/scripts/check-leads.js

import { followUpState, leadSummary, leadMessage, normalizePhone, type LeadStatus } from '../lib/leads'
import { type Country } from '../lib/locale'
import { waDigits } from '../lib/phone'

const today = '2026-10-29' // a Thursday

// Timestamps without a zone are read as local time, so the results don't depend on where this runs
const lead = (status: LeadStatus, follow_up_date: string | null, created_at = '2026-10-20T10:00:00', updated_at = created_at) =>
  ({ name: 'Rohan Mehta', status, follow_up_date, created_at, updated_at })

console.log('1. Follow-up state (today 29 Oct)')
const states: [string, ReturnType<typeof lead>][] = [
  ['new, follow-up 27 Oct', lead('new', '2026-10-27')],
  ['trial, follow-up 29 Oct', lead('trial', '2026-10-29')],
  ['new, follow-up 2 Nov', lead('new', '2026-11-02')],
  ['new, no follow-up', lead('new', null)],
  ['joined, follow-up 27 Oct (closed)', lead('joined', '2026-10-27')],
  ['lost, follow-up 29 Oct (closed)', lead('lost', '2026-10-29')],
]
for (const [label, l] of states) console.log(`   ${label.padEnd(36)} → ${followUpState(l, today)}`)

console.log('\n2. Summary numbers')
// A lead added late on Sunday 1 Nov: in the week of Mon 26 Oct, not in the week of Mon 2 Nov
const sundayLead = lead('new', null, '2026-11-01T23:30:00')
const mondayLead = lead('new', null, '2026-11-02T00:15:00')
console.log('   Sun 1 Nov → new this week:', leadSummary([sundayLead, mondayLead], '2026-11-01').newThisWeek, '(expect 1: only the Sunday lead)')
console.log('   Mon 2 Nov → new this week:', leadSummary([sundayLead, mondayLead], '2026-11-02').newThisWeek, '(expect 1: only the Monday lead)')

const october = [
  lead('new', '2026-10-27'),                                                // overdue
  lead('trial', '2026-10-29'),                                              // due today
  lead('new', '2026-10-30', '2026-10-27T09:00:00'),                         // upcoming, added this week
  lead('joined', null, '2026-10-10T09:00:00', '2026-10-15T12:00:00'),       // joined this month
  lead('joined', null, '2026-10-12T09:00:00', '2026-10-28T12:00:00'),       // joined this month
  lead('lost', null, '2026-10-05T09:00:00', '2026-10-21T12:00:00'),         // lost this month
  lead('lost', null, '2026-09-01T09:00:00', '2026-09-20T12:00:00'),         // lost last month: not counted
]
console.log('   29 Oct, sample month:', JSON.stringify(leadSummary(october, today)))
console.log('     expect dueToday 1, overdue 1, newThisWeek 1, joined 2, lost 1, conversion 67%')
const quietMonth = [lead('new', '2026-11-03', '2026-10-01T09:00:00'), lead('lost', null, '2026-09-01T09:00:00', '2026-09-20T12:00:00')]
console.log('   29 Oct, 0 joined / 0 lost:', JSON.stringify(leadSummary(quietMonth, today)), '(expect conversionPct null)')

console.log('\n3. WhatsApp wording')
for (const businessType of ['gym', 'martial_arts']) {
  for (const status of ['new', 'trial', 'lost'] as LeadStatus[]) {
    console.log(`   ${businessType} · ${status}: ${leadMessage({ name: 'Rohan Mehta', status }, 'Iron Gym', businessType)}`)
  }
}

console.log('\n4. Phone numbers (India)')
for (const raw of ['+91 98490 11234', '098490 11234', '9849011234']) {
  console.log(`   ${JSON.stringify(raw).padEnd(18)} → ${normalizePhone(raw, 'IN')}`)
}

console.log('\n5. Phone numbers (every country): expected → got')
let failures = 0
const phones: [Country, string, string][] = [
  ['IN', '+91 98490 11234', '9849011234'], ['IN', '098490 11234', '9849011234'], ['IN', '98490', '98490'], ['IN', '', ''],
  ['US', '+1 (415) 555-0134', '4155550134'], ['US', '14155550134', '4155550134'],
  ['AE', '+971 50 123 4567', '501234567'], ['AE', '050 123 4567', '501234567'], ['AE', '50 123 4567', '501234567'],
  ['AE', '00971501234567', '501234567'], ['AE', '971501234567', '501234567'],
  ['AE', '+44 7911 123456', '+447911123456'], ['AE', '+91 98490 11234', '+919849011234'],
]
for (const [country, raw, expect] of phones) {
  const got = normalizePhone(raw, country)
  // Saving again must not change it, and WhatsApp must open the same number as the one typed
  const ok = got === expect && normalizePhone(got, country) === got && waDigits(got, country) === waDigits(raw, country)
  if (!ok) failures++
  console.log(`   ${ok ? 'ok  ' : 'FAIL'} ${country} ${JSON.stringify(raw).padEnd(22)} ${expect} → ${got}`)
}
if (failures) { console.log(`\n${failures} failed`); process.exit(1) }
console.log('\nAll phone checks passed')
