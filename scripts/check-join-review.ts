// Checks the dojo's side of the parent form (lib/join-review.ts) with sample forms. Fails (exit 1) on a wrong answer.
//   npx tsx scripts/check-join-review.ts

import { type JoinRequest, addedMessage, matches, prefill, trainingText } from '../lib/join-review'

let failed = 0
const check = (label: string, value: unknown, expected: unknown) => {
  const ok = JSON.stringify(value) === JSON.stringify(expected)
  if (!ok) failed++
  console.log(`   ${ok ? 'ok  ' : 'FAIL'} ${label.padEnd(52)} → ${JSON.stringify(value)}${ok ? '' : ` (expected ${JSON.stringify(expected)})`}`)
}

const form: JoinRequest = {
  id: 'f1', form_id: 'x', position: 0, for_self: false, full_name: 'Aarav Rao', date_of_birth: '2017-05-04', gender: 'Male', medical_conditions: null,
  phone: null, guardian_name: 'Priya Rao', guardian_phone: '+919876543210', guardian_relation: 'Mother', branch_id: 'kok', batch_id: 'eve',
  already_training: false, rank_id: null, belt_since: null, joined_on: null, status: 'waiting', created_at: '2026-12-28T06:00:00Z',
}
const person = (id: string, p: object) => ({ id, full_name: 'Aarav Rao', date_of_birth: null, phone: null, guardian_phone: null, archived_at: null, ...p })
const same = (p: object) => matches(form, [person('p', p)], 'IN').same.length
const family = (p: object) => matches(form, [person('p', p)], 'IN').family.length

console.log('1. already in the list?')
check('same name, no date of birth on record', same({}), 1)
check('same name, same date of birth', same({ date_of_birth: '2017-05-04' }), 1)
check('same name, another date of birth and phone', same({ date_of_birth: '2012-01-01', guardian_phone: '+919000000001' }), 0)
check('first name + parent phone (old 10-digit)', same({ full_name: 'aarav', date_of_birth: '2016-05-04', guardian_phone: '9876543210' }), 1)
check('first name + date of birth, other surname', same({ full_name: 'Aarav Kumar', date_of_birth: '2017-05-04' }), 1)
check('only the first name', same({ full_name: 'Aarav Kumar' }), 0)
check('spaces and capitals', same({ full_name: ' AARAV   rao ' }), 1)
check('archived counts too, active first', matches(form, [person('a', { archived_at: '2026-01-01' }), person('b', {})], 'IN').same.map(p => p.id), ['b', 'a'])
check('another child, same phone = family', [same({ full_name: 'Diya Rao', guardian_phone: '+919876543210' }), family({ full_name: 'Diya Rao', guardian_phone: '+919876543210' })], [0, 1])
check('archived brother is not mentioned', family({ full_name: 'Diya Rao', guardian_phone: '+919876543210', archived_at: '2026-01-01' }), 0)
check('a form is never its own double', matches(form, [form], 'IN').same.length, 0)
check('Hindi names compare', matches({ ...form, full_name: 'आरव राव' }, [person('p', { full_name: 'आरव राव' }), person('q', { full_name: 'आरवी राव' })], 'IN').same.map(p => p.id), ['p'])

console.log('2. Add Student filled in')
const opts = {
  home: 'IN' as const, branches: [{ id: 'kok', is_archived: false }, { id: 'gach', is_archived: false }],
  batches: [{ id: 'eve', branch_id: 'kok', is_archived: false }, { id: 'old', branch_id: 'kok', is_archived: true }, { id: 'g1', branch_id: 'gach', is_archived: false }],
  rankIds: ['yellow'], last: null,
}
const last = { branch_id: 'gach', batch_id: 'g1', plan_type: '3 Months', amount: '4500' }
const fill = (r: object = {}, o: object = {}) => prefill({ ...form, ...r }, { ...opts, ...o })
check('parent phone as local digits', [fill().fields.guardian_phone, fill().fields.guardian_phone_country], ['9876543210', 'IN'])
check('a UAE parent keeps the country', [fill({ guardian_phone: '+971501234567' }).fields.guardian_phone, fill({ guardian_phone: '+971501234567' }).fields.guardian_phone_country], ['501234567', 'AE'])
check("the parent's batch wins over the last one", fill({}, { last }).fields.batch_id, 'eve')
check('no batch: the last one used', [fill({ branch_id: null, batch_id: null }, { last }).fields.batch_id, fill({ branch_id: null, batch_id: null }, { last }).fields.branch_id], ['g1', 'gach'])
check('... but not at another branch', [fill({ batch_id: null }, { last }).fields.batch_id, fill({ batch_id: null }, { last }).fields.branch_id], ['', 'kok'])
check('archived batch: left empty', fill({ batch_id: 'old' }).fields.batch_id, '')
check('plan and amount from last time', [fill({}, { last }).fields.plan_type, fill({}, { last }).fields.amount_paid, fill({}, { last }).usedLast], ['3 Months', '4500', ['plan', 'amount']])
check('nothing remembered: no plan set', ['plan_type' in fill().fields, fill().usedLast], [false, []])
check('new student: dates follow the fee start', [fill().fields.belt_since, fill().fields.joined_on], [null, null])
check('trains there, no dates given: left empty', [fill({ already_training: true }).fields.belt_since, fill({ already_training: true }).fields.joined_on], ['', ''])
check('belt turned off since: not filled in', fill({ already_training: true, rank_id: 'gone' }).fields.rank_id, '')
check('adult: own phone, no parent', [fill({ for_self: true, phone: '+919876543210', guardian_phone: null }).fields.child, fill({ for_self: true, phone: '+919876543210', guardian_phone: null }).fields.phone], [false, '9876543210'])

console.log('3. words')
check('new', trainingText(form, '', 'IN'), 'New to the dojo')
check('trains there', trainingText({ already_training: true, belt_since: '2025-03-03', joined_on: null }, 'Yellow', 'IN'), 'Already trains here · Yellow since 3 Mar 2025')
const msg = addedMessage({ person: form, dojo: 'Zen Dojo', batch: { name: 'Juniors', days: ['Mon', 'Wed'], start_time: '17:00', end_time: '18:00' }, country: 'IN' })
console.log(msg.text)
check('to the parent', msg.url.startsWith('https://wa.me/919876543210?text='), true)
check('names the child, not the parent, as added', msg.text.includes('Aarav is now added at Zen Dojo.'), true)
check('no number: WhatsApp asks for the chat', addedMessage({ person: { full_name: 'A' }, dojo: 'Z', batch: null, country: 'IN' }).hasNumber, false)

console.log(failed ? `\n${failed} wrong` : '\nAll right')
process.exit(failed ? 1 : 0)
