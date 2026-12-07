// Staff photo rules (lib/staff-photo.ts). Run:
//   npx tsc scripts/check-staff-photo.ts --outDir /tmp/csp --module commonjs --target es2020 --skipLibCheck && node /tmp/csp/scripts/check-staff-photo.js
import { strict as assert } from 'node:assert'
import { initials, squareCrop, PHOTO_SIDE, MAX_UPLOAD_BYTES } from '../lib/staff-photo'

assert.equal(initials('Grand Master'), 'GM')
assert.equal(initials('  Ravi  '), 'R')
assert.equal(initials('Dhanvanthi K S'), 'DS')
assert.equal(initials(''), '?')
assert.equal(initials(null), '?')

assert.deepEqual(squareCrop(4000, 3000), { sx: 500, sy: 0, side: 3000 })   // landscape: middle of the width
assert.deepEqual(squareCrop(3000, 4000), { sx: 0, sy: 500, side: 3000 })   // portrait: middle of the height
assert.deepEqual(squareCrop(320, 320), { sx: 0, sy: 0, side: 320 })

// A 320 px JPEG is tens of KB: the server limit leaves plenty of room and stays far under the bucket's 5 MB
assert.equal(PHOTO_SIDE, 320)
assert.ok(MAX_UPLOAD_BYTES >= 200 * 1024 && MAX_UPLOAD_BYTES < 5 * 1024 * 1024)
console.log('check-staff-photo: all passed')
