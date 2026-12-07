// Owner name rules (lib/owner-name.ts). Run:
//   npx tsc scripts/check-owner-name.ts --outDir /tmp/con --module commonjs --target es2020 --skipLibCheck && node /tmp/con/scripts/check-owner-name.js
import { strict as assert } from 'node:assert'
import { isPlaceholderOwnerName, signedInLabel, staffHeader } from '../lib/owner-name'

assert.equal(isPlaceholderOwnerName('Syed Fitness Admin'), true)
assert.equal(isPlaceholderOwnerName('FitLoft admin'), true)
assert.equal(isPlaceholderOwnerName('Admin'), true)
assert.equal(isPlaceholderOwnerName(''), true)
assert.equal(isPlaceholderOwnerName(null), true)
assert.equal(isPlaceholderOwnerName('Anand Rao'), false)
assert.equal(isPlaceholderOwnerName('Administrator Singh'), false)

assert.equal(signedInLabel('company_admin', 'Anand Rao'), 'Anand Rao · Owner')
assert.equal(signedInLabel('company_admin', 'Grand Master  Kushal'), 'Grand Master Kushal · Owner')
assert.equal(signedInLabel('company_admin', 'Syed Fitness Admin'), 'Owner')
assert.equal(signedInLabel('partner', '  Suresh  Kumar '), 'Suresh Kumar · Partner')
assert.equal(signedInLabel('partner', ''), 'Partner')
assert.equal(signedInLabel('coach', 'Ravi'), '')
assert.equal(signedInLabel(null, 'Anand'), '')
assert.deepEqual(staffHeader('company_admin', ' Grand  Master '), { name: 'Grand Master', role: 'Owner' })
assert.deepEqual(staffHeader('company_admin', 'DSSKA Admin'), { name: '', role: 'Owner' })
assert.deepEqual(staffHeader('partner', 'Suresh Kumar'), { name: 'Suresh Kumar', role: 'Partner' })
assert.deepEqual(staffHeader('coach', 'Ravi'), { name: '', role: '' })
console.log('check-owner-name: all passed')
