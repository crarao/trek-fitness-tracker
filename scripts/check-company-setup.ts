// Copy setup from (lib/company-setup.ts). Run:
//   npx tsc scripts/check-company-setup.ts --outDir /tmp/con --module commonjs --target es2020 --skipLibCheck && node /tmp/con/scripts/check-company-setup.js
import { strict as assert } from 'node:assert'
import { setupFields, setupChanges, copySources, relatedPlan, relatedText } from '../lib/company-setup'

const standard = {
  id: 's', name: 'Standard – Solo dojo', is_test: true, company_type: 'coach', business_type: 'martial_arts',
  country: 'IN', currency: 'INR', multi_country_enabled: false, allowed_currencies: ['INR'],
  client_limit: 60, pt_limit: 60, partner_limit: 1, partner_word: ' Manager ', owner_word: 'Master',
  client_module_enabled: true, ai_plans_enabled: false, ai_diet_enabled: false, ai_insights_enabled: false,
  feedback_enabled: false, session_notes_enabled: true, staff_photos_enabled: true, membership_reports_enabled: false,
  grading_enabled: true, client_settings: { client_login: true },
  owner_branches_enabled: true, branch_limit: 3,
  // never copied
  slug: 'std', upi_id: 'x@upi', logo_url: 'l', notes: 'n', is_active: false, trial_end: '2026-12-31',
}
const target = {
  id: 't', name: 'New Dojo', company_type: 'gym', business_type: 'martial_arts', country: 'IN', currency: 'INR',
  multi_country_enabled: false, allowed_currencies: ['INR'], client_limit: 100, pt_limit: null, partner_limit: 2,
  partner_word: null, owner_word: null, client_module_enabled: true, ai_plans_enabled: true, ai_diet_enabled: true,
  ai_insights_enabled: false, feedback_enabled: false, session_notes_enabled: true, staff_photos_enabled: false,
  membership_reports_enabled: false, grading_enabled: false, client_settings: {},
  owner_branches_enabled: false, branch_limit: null,
  slug: 'newdojo', upi_id: null, logo_url: null, notes: null, is_active: true, trial_end: '2027-01-01',
}

// What is copied, and what never is
const f = setupFields(standard, target)
assert.equal(f.company_type, 'coach')
assert.equal(f.partner_word, 'Manager')
assert.equal(f.owner_word, 'Master')
assert.equal(f.client_limit, 60)
assert.equal(f.owner_branches_enabled, true)
assert.equal(f.branch_limit, 3)
assert.ok(setupChanges(f, target).some(c => c.key === 'branch_limit' && c.from === 'no limit' && c.to === '3'))
assert.equal(f.grading_enabled, true)
for (const k of ['slug', 'upi_id', 'logo_url', 'notes', 'is_active', 'trial_end', 'name', 'id', 'is_test']) assert.ok(!(k in f), k)
// Client app setup: every switch stored, the source's effective values (its stored over the solo dojo defaults)
const cs = f.client_settings as Record<string, boolean>
assert.equal(cs.client_login, true)
assert.equal(cs.client_can_log_sessions, false)
assert.equal(Object.keys(cs).length, 7)
// A column the target doesn't have yet (its SQL hasn't run) is left out
const noOwnerWord: Record<string, unknown> = { ...target }; delete noOwnerWord.owner_word
assert.ok(!('owner_word' in setupFields(standard, noOwnerWord)))
// Create: the form's own fields are left out (the form wins)
const fc = setupFields(standard, standard, { forCreate: true })
for (const k of ['company_type', 'business_type', 'country', 'currency', 'allowed_currencies', 'owner_word']) assert.ok(!(k in fc), k)
assert.equal(fc.partner_limit, 1)

// Change list: only what differs, readable values
const ch = setupChanges(f, target)
const by = Object.fromEntries(ch.map(c => [c.key, c]))
assert.deepEqual([by.company_type.from, by.company_type.to], ['Gym', 'Individual coach'])
assert.deepEqual([by.pt_limit.from, by.pt_limit.to], ['no limit', '60'])
assert.deepEqual([by.ai_plans_enabled.from, by.ai_plans_enabled.to], ['ON', 'OFF'])
assert.deepEqual([by.partner_word.from, by.partner_word.to], ['default (Partner)', 'Manager'])
assert.deepEqual([by.owner_word.from, by.owner_word.to], ['default (Owner)', 'Master'])
assert.ok(by['client_settings.client_login'])
assert.ok(!by.country && !by.feedback_enabled && !by.client_module_enabled)
// Copying onto itself changes nothing
assert.equal(setupChanges(setupFields(standard, standard), standard).length, 0)
// Empty word vs null = same
assert.equal(setupChanges({ owner_word: null }, { owner_word: '' }).length, 0)

// Sources: test accounts (standards) first, then by name, never the company itself
const list = copySources([{ id: 'b', name: 'Beta' }, { id: 'a', name: 'Alpha' }, { id: 's', name: 'Std', is_test: true }, { id: 't', name: 'Target' }], 't')
assert.deepEqual(list.map(c => c.id), ['s', 'a', 'b'])

// Belts / activities / absence message: only added
const p1 = relatedPlan({ belts: 9, activities: ['Kata', 'Kumite', ' kata '], template: true }, { belts: 0, activities: ['KUMITE'], template: false })
assert.equal(p1.belts, 9)
assert.deepEqual(p1.activities, ['Kata'])
assert.equal(p1.template, true)
assert.equal(relatedText(p1), '9 belts · 1 class activity · the absence message')
const p2 = relatedPlan({ belts: 9, activities: [], template: true }, { belts: 3, activities: [], template: true })
assert.equal(p2.belts, 0)
assert.match(p2.beltsSkipped, /has 3 belts already/)
assert.equal(p2.template, false)
assert.match(p2.templateSkipped, /own absence message/)
assert.equal(relatedText(p2), '')
// Target tables missing (null) = nothing added there
const p3 = relatedPlan({ belts: 9, activities: ['Kata'], template: true }, { belts: null, activities: null, template: null })
assert.equal(p3.belts, 0); assert.deepEqual(p3.activities, []); assert.equal(p3.template, false)

console.log('check-company-setup: all passed')
