// Checks the parent form rules (lib/join-form.ts, lib/qr.ts) with sample forms. Fails (exit 1) on a wrong answer.
//   npx tsc scripts/check-join-form.ts --outDir /tmp/cjoin --module commonjs --target es2020 --skipLibCheck --esModuleInterop && NODE_PATH=node_modules node /tmp/cjoin/scripts/check-join-form.js

import { CODE_CHARS, CODE_LENGTH, EMPTY_STUDENT, MAX_CHILDREN, joinRows, namesText, shareText, validCode } from '../lib/join-form'
import { qrMatrix } from '../lib/qr'

let failed = 0
const check = (label: string, value: unknown, expected: unknown) => {
  const ok = JSON.stringify(value) === JSON.stringify(expected)
  if (!ok) failed++
  console.log(`   ${ok ? 'ok  ' : 'FAIL'} ${label.padEnd(52)} → ${JSON.stringify(value)}${ok ? '' : ` (expected ${JSON.stringify(expected)})`}`)
}

const today = '2026-12-28'
const choices = { branches: [{ id: 'kok' }, { id: 'gach' }], batches: [{ id: 'eve', branch_id: 'kok' }], belts: [{ id: 'yellow' }] }
const child = { ...EMPTY_STUDENT, full_name: ' Aarav  Rao ', date_of_birth: '2017-05-04', medical_none: true, already_training: false }
const form = { for_self: false, guardian_name: 'Priya', guardian_relation: 'Mother', phone_country: 'IN', phone: '98765 43210', consent: true, students: [child] }
const run = (patch: object, student: object = {}) => {
  const res = joinRows({ ...form, students: [{ ...child, ...student }], ...patch }, choices, today)
  return 'error' in res ? res.error : res.rows
}
const row = (patch: object, student: object = {}) => {
  const r = run(patch, student)
  return typeof r === 'string' ? { error: r } as never : r[0]
}

console.log('1. a good form')
check('name tidied', row({}).full_name, 'Aarav Rao')
check('parent phone saved with +91', row({}).guardian_phone, '+919876543210')
check("a child's own phone stays empty", row({}).phone, null)
check('None = no medical text, even if typed before', row({}, { medical: 'asthma' }).medical_conditions, null)
check('a batch sets its branch', row({}, { batch_id: 'eve' }).branch_id, 'kok')
check('adult: own phone, no parent', [row({ for_self: true }).phone, row({ for_self: true }).guardian_name, row({ for_self: true }).guardian_phone], ['+919876543210', null, null])

console.log('2. what is refused')
check('no name', run({}, { full_name: ' ' }), "Enter the child's full name")
check('no date of birth', run({}, { date_of_birth: '' }), "Enter the child's date of birth")
check('born tomorrow', run({}, { date_of_birth: '2026-12-29' }), "Date of birth can't be in the future")
check('medical not answered', run({}, { medical_none: false }), 'Write any medical conditions or injuries, or tick None')
check('already training not answered', run({}, { already_training: null }), 'Tell us if your child already trains at this dojo')
check('no relation', run({ guardian_relation: '' }), 'Pick Mother, Father or Guardian')
check('short phone', typeof run({ phone: '12345' }), 'string')
check('unknown country', run({ phone_country: 'XX' }), 'Pick the country code of your phone number')
check('consent must be ticked', run({ consent: 'yes' }), 'Tick the box to let the dojo keep these details')
check("another dojo's batch", run({}, { batch_id: 'other' }), 'That batch is no longer offered. Pick another, or Not sure')
check("another dojo's branch", run({}, { branch_id: 'other' }), 'That branch is no longer offered. Pick another, or Not sure')
check('batch at another branch', run({}, { batch_id: 'eve', branch_id: 'gach' }), 'That batch is at another branch')
check('second child named in the message', run({ students: [child, { ...child, full_name: '' }] }), "Child 2: Enter the child's full name")
check('too many children', run({ students: Array(MAX_CHILDREN + 1).fill(child) }), `Send at most ${MAX_CHILDREN} at a time`)
check('rubbish body', [null, 'x', { students: [null] }].map(b => 'error' in joinRows(b, choices, today)), [true, true, true])

console.log('3. already trains here')
const trains = { already_training: true, rank_id: 'yellow', belt_since: '2026-03-01', joined_on: '2024-06-01' }
check('belt and dates kept', [row({}, trains).rank_id, row({}, trains).belt_since, row({}, trains).joined_on], ['yellow', '2026-03-01', '2024-06-01'])
check('a new student has none, even if typed before', [row({}, { ...trains, already_training: false }).rank_id, row({}, { ...trains, already_training: false }).joined_on], [null, null])
check('unknown belt', run({}, { ...trains, rank_id: 'x' }), 'Pick a belt from the list')
check('joined before being born', run({}, { ...trains, joined_on: '2010-01-01' }), 'A date is before the date of birth. Please check')

console.log('4. link, message, QR')
check('code length and letters', [CODE_LENGTH, /[01oli]/.test(CODE_CHARS), validCode('k7m2xq9a'), validCode('K7M2'), validCode("a' or 1")], [8, false, true, false, false])
check('WhatsApp (India)', shareText('Zen Dojo', 'https://x/join/k7m2xq9a', 'IN'), 'Namaste 🙏\nZen Dojo keeps its student records online. Whether you already train here or are just joining, please fill in this short form, one for each family:\nhttps://x/join/k7m2xq9a')
check('names', [namesText(['A']), namesText(['A', 'B']), namesText(['A', 'B', 'C'])], ['A', 'A and B', 'A, B and C'])
const qr = qrMatrix('https://getcoachboard.com/join/k7m2xq9a')
check('QR is a square with a corner marker', [qr.length === qr[0].length, qr[0].slice(0, 8)], [true, [true, true, true, true, true, true, true, false]])

if (failed) { console.error(`\n${failed} wrong`); process.exit(1) }
console.log('\nAll right')
