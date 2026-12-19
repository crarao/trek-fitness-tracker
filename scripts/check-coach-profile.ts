// Coach profile rules (lib/coach-profile.ts). Run:
//   npx tsc scripts/check-coach-profile.ts --outDir /tmp/ccp --module commonjs --target es2020 --skipLibCheck && node /tmp/ccp/scripts/check-coach-profile.js
import { strict as assert } from 'node:assert'
import {
  COACH_CATEGORIES, MAX_CATEGORIES, handleFromName, uniqueHandle, validHandle, toggleCategory, pickedText,
  cleanInstagram, cleanProfile, monthsSince, shownStats, statLine, floorNote, profileAddress, previewPath,
  trialMessage, trialLink, cardFrom, coachTitle, nameWithoutCoach, certificationsFromText, EMPTY_PROFILE, type PublicCoachProfile,
} from '../lib/coach-profile'

// Handle from the name
assert.equal(handleFromName('Imran Khan'), 'imran')
assert.equal(handleFromName('Coach Priya S'), 'priya')
assert.equal(handleFromName('  Dr. Arjun  '), 'arjun')
assert.equal(handleFromName('José'), 'jose')
assert.equal(handleFromName('A B'), 'a')
assert.equal(handleFromName(''), 'coach')
assert.equal(handleFromName(null), 'coach')
assert.ok(validHandle(handleFromName('Imran Khan')))
assert.equal(uniqueHandle('imran', []), 'imran')
assert.equal(uniqueHandle('imran', ['imran']), 'imran-2')
assert.equal(uniqueHandle('imran', ['imran', 'imran-2', 'imran-3']), 'imran-4')
assert.ok(validHandle('imran-2'))
assert.ok(!validHandle('Imran'))
assert.ok(!validHandle('-imran'))
assert.ok(!validHandle('imran/../x'))

// Categories: max 4, a 5th tap does nothing, tapping a picked one removes it
let picked: string[] = []
for (const c of COACH_CATEGORIES.slice(0, 5)) picked = toggleCategory(picked, c)
assert.equal(picked.length, MAX_CATEGORIES)
assert.ok(!picked.includes(COACH_CATEGORIES[4]))
picked = toggleCategory(picked, COACH_CATEGORIES[0])
assert.equal(picked.length, 3)
assert.equal(pickedText(3), '3 of 4 picked')

// Instagram
assert.equal(cleanInstagram('@imran.fit'), 'imran.fit')
assert.equal(cleanInstagram('https://www.instagram.com/imran.fit/?hl=en'), 'imran.fit')
assert.equal(cleanInstagram('instagram.com/imran_fit'), 'imran_fit')
assert.equal(cleanInstagram('  '), null)

// Cleaning / checks
const ok = cleanProfile({
  tagline: '  Strength   coach ', categories: ['Fat loss', 'Nope', 'Fat loss'], years_coaching: '7', languages: 'English, Hindi',
  bio: 'Hello', certifications: ['ACE', '  ', 'CPR'], instagram: '@imran', show_sessions: false,
})
assert.equal(ok.problem, null)
assert.equal(ok.value.tagline, 'Strength coach')
assert.deepEqual(ok.value.categories, ['Fat loss'])
assert.equal(ok.value.years_coaching, 7)
assert.deepEqual(ok.value.certifications, ['ACE', 'CPR'])
assert.equal(ok.value.instagram, 'imran')
assert.equal(ok.value.show_sessions, false)
assert.equal(ok.value.show_clients, true)
assert.ok(cleanProfile({ tagline: 'x'.repeat(61) }).problem)
assert.ok(cleanProfile({ bio: 'x'.repeat(401) }).problem)
assert.ok(cleanProfile({ years_coaching: -1 }).problem)
assert.ok(cleanProfile({ years_coaching: 'abc' }).problem)
assert.ok(cleanProfile({ instagram: 'bad!handle' }).problem)
assert.equal(cleanProfile({ categories: [...COACH_CATEGORIES] }).problem, 'Pick up to 4 categories')
assert.deepEqual(certificationsFromText('ACE\n\n CPR \n'), ['ACE', 'CPR'])

// Months since the first logged session
assert.equal(monthsSince(null, '2026-12-17'), 0)
assert.equal(monthsSince('2026-12-01', '2026-12-17'), 0)
assert.equal(monthsSince('2026-11-17', '2026-12-17'), 1)
assert.equal(monthsSince('2026-11-18', '2026-12-17'), 0)
assert.equal(monthsSince('2025-12-17', '2026-12-17'), 12)

// Floors + switches
const all = { show_sessions: true, show_clients: true, show_months: true }
assert.deepEqual(shownStats({ sessions: 19, clients: 2, months: 0 }, all), [])
const shown = shownStats({ sessions: 240, clients: 18, months: 9 }, all)
assert.deepEqual(shown.map(s => s.key), ['sessions', 'clients', 'months'])
assert.equal(statLine(shown), '240 sessions coached · 18 clients coached · 9 months on CoachBoard')
assert.deepEqual(shownStats({ sessions: 20, clients: 3, months: 1 }, all).map(s => s.text), ['20 sessions coached', '3 clients coached', '1 month on CoachBoard'])
assert.deepEqual(shownStats({ sessions: 240, clients: 18, months: 9 }, { ...all, show_clients: false }).map(s => s.key), ['sessions', 'months'])
assert.equal(floorNote('sessions'), 'Shows once you reach 20 sessions')
assert.equal(floorNote('months'), 'Shows once you reach 1 month')

// Addresses + WhatsApp
assert.equal(profileAddress('infiniti', 'imran'), 'infiniti.getcoachboard.com/coaches/imran')
assert.equal(profileAddress(null, 'imran'), null)
assert.equal(previewPath('infiniti', 'imran'), '/coaches/imran?company=infiniti')
assert.equal(trialMessage('Imran Khan'), "Hi, I'd like to know about training with Coach Imran")
// A name typed with "Coach" in front never reads "Coach Coach" (18 Dec)
assert.equal(nameWithoutCoach('Coach Srinivas'), 'Srinivas')
assert.equal(nameWithoutCoach('  coach.  Ravi  Kumar '), 'Ravi Kumar')
assert.equal(nameWithoutCoach('Coach Coach Ravi'), 'Ravi')
assert.equal(nameWithoutCoach('Coach'), 'Coach')
assert.equal(nameWithoutCoach('Coachella Rao'), 'Coachella Rao')
assert.equal(nameWithoutCoach(null), '')
assert.equal(coachTitle('Srinivas'), 'Coach Srinivas')
assert.equal(coachTitle('Coach Srinivas'), 'Coach Srinivas')
assert.equal(trialMessage('Coach Srinivas'), "Hi, I'd like to know about training with Coach Srinivas")
assert.ok(trialLink('919876543210', 'Imran Khan').startsWith('https://wa.me/919876543210?text=Hi%2C%20I'))

// Report block: up to 3 categories, one stat line
const profile: PublicCoachProfile = {
  gym: { name: 'Infiniti', logo_url: null, logo_needs_dark_bg: true, whatsapp: null },
  coach: { name: 'Imran Khan', photo_url: null },
  handle: 'imran', ...EMPTY_PROFILE, categories: ['Fat loss', 'Beginners', 'Mobility', 'Seniors 50+'],
  stats: shown, address: 'infiniti.getcoachboard.com/coaches/imran',
}
const card = cardFrom(profile)
assert.equal(card.categories.length, 3)
assert.equal(card.statLine, '240 sessions coached · 18 clients coached · 9 months on CoachBoard')
assert.equal(card.address, 'infiniti.getcoachboard.com/coaches/imran')

console.log('check-coach-profile: all passed')
