// Manager switches + the gym's word for a partner login (lib/staff-permissions.ts). Run:
//   npx tsc scripts/check-staff-permissions.ts --outDir /tmp/csp --module commonjs --target es2020 --skipLibCheck && node /tmp/csp/scripts/check-staff-permissions.js
import { strict as assert } from 'node:assert'
import {
  staffCan, normalizePermissions, permissionSummary, partnerWord, partnerWordPlural, partnerWordProblem, PERMISSION_KEYS, canTrain,
} from '../lib/staff-permissions'
import { staffHeader } from '../lib/owner-name'

// Owner and super admin: always everything, whatever is stored
for (const k of PERMISSION_KEYS) {
  assert.equal(staffCan('company_admin', { [k]: false }, k), true)
  assert.equal(staffCan('super_admin', null, k), true)
}
// Partner: missing column / key = allowed (partners added before 8 Dec keep full access)
assert.equal(staffCan('partner', null, 'money'), true)
assert.equal(staffCan('partner', {}, 'leads'), true)
assert.equal(staffCan('partner', { money: false }, 'money'), false)
assert.equal(staffCan('partner', { money: false }, 'members'), true)
assert.equal(staffCan('partner', { money: 'false' }, 'money'), true)   // only a real false refuses (same as the database)
assert.equal(staffCan('partner', 'junk', 'money'), true)
// Other roles never pass the owner-level check
assert.equal(staffCan('coach', null, 'money'), false)
assert.equal(staffCan('client', null, 'members'), false)
assert.equal(staffCan(null, null, 'members'), false)

// What gets saved: every key, booleans only
assert.deepEqual(normalizePermissions({ money: false, leads: 0, extra: false }),
  { money: false, members: true, leads: true, coaches: true, training: true })
assert.deepEqual(normalizePermissions(null), { money: true, members: true, leads: true, coaches: true, training: true })

assert.equal(permissionSummary(null), 'Full access')
assert.equal(permissionSummary({ money: false, leads: false }), 'No money · No enquiries')
assert.equal(permissionSummary({ money: false, members: false, leads: false, coaches: false, training: false }), 'View only')

// The gym's word
assert.equal(partnerWord(null), 'Partner')
assert.equal(partnerWord({ partner_word: '  ' }), 'Partner')
assert.equal(partnerWord({ partner_word: ' Branch   Manager ' }), 'Branch Manager')
assert.equal(partnerWordPlural({ partner_word: 'Manager' }), 'Managers')
assert.equal(partnerWordPlural({ partner_word: 'Sales' }), 'Sales')
assert.equal(partnerWordPlural(null), 'Partners')
assert.equal(partnerWordProblem(''), null)
assert.equal(partnerWordProblem('Manager'), null)
assert.equal(partnerWordProblem('Front-desk Lead'), null)
assert.ok(partnerWordProblem('M'))
assert.ok(partnerWordProblem('Manager123'))
assert.ok(partnerWordProblem('A very long name for a role'))

// Header: the gym's word replaces "Partner"; the owner stays "Owner"
assert.deepEqual(staffHeader('partner', 'Ravi Kumar', 'Manager'), { name: 'Ravi Kumar', role: 'Manager' })
assert.deepEqual(staffHeader('partner', 'Ravi Kumar'), { name: 'Ravi Kumar', role: 'Partner' })
assert.deepEqual(staffHeader('company_admin', 'Anand', 'Manager'), { name: 'Anand', role: 'Owner' })

// Roll call / All of today: who may save training
assert.equal(canTrain('coach', null), true)
assert.equal(canTrain('company_admin', { training: false }), true)
assert.equal(canTrain('partner', null), true)
assert.equal(canTrain('partner', { training: false }), false)
assert.equal(canTrain('client', null), false)

console.log('check-staff-permissions: all passed')
