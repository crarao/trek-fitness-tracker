// Owner name rules (lib/owner-name.ts). Run:
//   npx tsc scripts/check-owner-name.ts --outDir /tmp/con --module commonjs --target es2020 --skipLibCheck && node /tmp/con/scripts/check-owner-name.js
import { strict as assert } from 'node:assert'
import { isPlaceholderOwnerName, signedInLabel, staffHeader, staffSubline, nameRepeats } from '../lib/owner-name'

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
// Header small line (12 Dec): a solo master's company named after them isn't repeated
assert.equal(nameRepeats('Shubhan', 'Shubhan Raju'), true)
assert.equal(nameRepeats('Shubhan Raju', 'shubhan'), true)
assert.equal(nameRepeats('Shubhan', 'Shubhan Karate Academy'), true)
assert.equal(nameRepeats('Ravi', 'Shubhan Raju'), false)
assert.equal(nameRepeats('', 'Shubhan Raju'), false)
const master = { name: 'Shubhan', role: 'Master' }
assert.equal(staffSubline(master, 'Shubhan Raju', { soloCompany: true, isOwner: true }), 'Master')
assert.equal(staffSubline(master, 'Zen Dojo', { soloCompany: true, isOwner: true }), 'Zen Dojo · Master')
assert.equal(staffSubline({ name: 'Shubhan', role: 'Owner' }, 'Shubhan Fitness', { soloCompany: false, isOwner: true }), 'Shubhan Fitness · Owner')
assert.equal(staffSubline({ name: 'Shubhan', role: 'Manager' }, 'Shubhan Raju', { soloCompany: true, isOwner: false }), 'Shubhan Raju · Manager')
assert.equal(staffSubline({ name: '', role: 'Owner' }, 'DSSKA', { fallback: 'Company Admin' }), 'Owner')
assert.equal(staffSubline({ name: '', role: '' }, 'DSSKA', { fallback: 'Company Admin' }), 'Company Admin')
console.log('check-owner-name: all passed')
