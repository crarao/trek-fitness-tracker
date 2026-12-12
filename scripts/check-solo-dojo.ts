// Individual karate master (solo dojo) rules (lib/company-type.ts, lib/clientSettings.ts, lib/owner-name.ts,
// lib/dojo-home.ts markedByName). Run:
//   npx tsc scripts/check-solo-dojo.ts --outDir /tmp/con --module commonjs --target es2020 --skipLibCheck && node /tmp/con/scripts/check-solo-dojo.js
import { strict as assert } from 'node:assert'
import { isSoloDojo, managersAllowed, ownerWord, defaultOwnerWord, showMarkerName, coachLoginsAllowed, noStaffCoaches } from '../lib/company-type'
import { getClientSettings, defaultClientSettings } from '../lib/clientSettings'
import { staffHeader } from '../lib/owner-name'
import { markedByName } from '../lib/dojo-home'

const gym = { company_type: 'gym', business_type: 'gym' }
const dojo = { company_type: 'gym', business_type: 'martial_arts' }
const soloGym = { company_type: 'coach', business_type: 'gym' }
const soloDojo = { company_type: 'coach', business_type: 'martial_arts' }

// Which is a solo dojo
assert.equal(isSoloDojo(soloDojo), true)
assert.equal(isSoloDojo(dojo), false)
assert.equal(isSoloDojo(soloGym), false)
assert.equal(isSoloDojo(null), false)

// Managers: gyms and dojos yes, solo coaches no, solo dojo yes; missing company_type = gym
assert.equal(managersAllowed(gym), true)
assert.equal(managersAllowed(dojo), true)
assert.equal(managersAllowed(soloGym), false)
assert.equal(managersAllowed(soloDojo), true)
assert.equal(managersAllowed({}), true)

// Owner word: stored value wins (trimmed, spaces squeezed), else Master for a solo dojo, else Owner
assert.equal(defaultOwnerWord(soloDojo), 'Master')
assert.equal(defaultOwnerWord(dojo), 'Owner')
assert.equal(defaultOwnerWord(soloGym), 'Owner')
assert.equal(ownerWord({ ...soloDojo, owner_word: null }), 'Master')
assert.equal(ownerWord({ ...soloDojo, owner_word: '  ' }), 'Master')
assert.equal(ownerWord({ ...dojo, owner_word: ' Grand   Master ' }), 'Grand Master')
assert.equal(ownerWord(gym), 'Owner')
assert.deepEqual(staffHeader('company_admin', 'Kushal', 'Manager', 'Master'), { name: 'Kushal', role: 'Master' })
assert.deepEqual(staffHeader('partner', 'Ravi', 'Manager', 'Master'), { name: 'Ravi', role: 'Manager' })
assert.deepEqual(staffHeader('company_admin', 'Kushal'), { name: 'Kushal', role: 'Owner' })

// Marker names: an individual coach / master's own name is hidden, a manager's or sensei's still shows
assert.equal(showMarkerName(soloDojo, 'company_admin'), false)
assert.equal(showMarkerName(soloGym, 'company_admin'), false)
assert.equal(showMarkerName(soloDojo, 'partner'), true)
assert.equal(showMarkerName(dojo, 'company_admin'), true)
const staff = { o: { full_name: 'Kushal Rao', role: 'company_admin' }, m: { full_name: 'Ravi K', role: 'partner' }, s: { full_name: 'Sensei Asha', role: 'coach' } }
assert.equal(markedByName([{ marked_by: 'o', present: true }], staff, 'Sensei', true), '')
assert.equal(markedByName([{ marked_by: 'o', present: true }], staff, 'Sensei'), 'Kushal')
assert.equal(markedByName([{ marked_by: 'm', present: true }], staff, 'Sensei', true), 'Ravi')
assert.equal(markedByName([{ marked_by: 's', present: true }], staff, 'Sensei'), 'Sensei Asha')

// Client app defaults: solo coaches let clients mark plan days done, a solo dojo doesn't (no plans)
assert.equal(defaultClientSettings(soloGym).client_can_log_sessions, true)
assert.equal(defaultClientSettings(soloDojo).client_can_log_sessions, false)
assert.equal(defaultClientSettings(dojo).client_can_log_sessions, false)
assert.equal(getClientSettings({ ...soloDojo, client_settings: {} }).client_can_log_sessions, false)
assert.equal(getClientSettings({ ...soloDojo, client_settings: { client_can_log_sessions: true } }).client_can_log_sessions, true)
assert.equal(getClientSettings({ ...soloGym, client_settings: {} }).client_can_log_sessions, true)

// Sensei logins (Super Admin switch, solo dojo only)
const soloDojoSenseis = { ...soloDojo, sensei_logins_enabled: true }
assert.equal(coachLoginsAllowed(gym), true)
assert.equal(coachLoginsAllowed(dojo), true)
assert.equal(coachLoginsAllowed(soloGym), false)
assert.equal(coachLoginsAllowed({ ...soloGym, sensei_logins_enabled: true }), false)   // only for a solo dojo
assert.equal(coachLoginsAllowed(soloDojo), false)
assert.equal(coachLoginsAllowed(soloDojoSenseis), true)
assert.equal(noStaffCoaches(soloDojo), true)
assert.equal(noStaffCoaches(soloDojoSenseis), false)
// With senseis, the master's own name shows again on "by …" lines (several teachers)
assert.equal(showMarkerName(soloDojoSenseis, 'company_admin'), true)
assert.equal(managersAllowed(soloDojoSenseis), true)
assert.equal(ownerWord(soloDojoSenseis), 'Master')

console.log('check-solo-dojo: all passed')
