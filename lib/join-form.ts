// Parent form for dojos (ROADMAP #146): /join/<code>, no login. Rules shared by the form (browser) and /api/join
// (server), so both refuse the same things with the same words. Check: scripts/check-join-form.ts
// Only for students who are not on the app yet. Nothing here makes a student: a form waits for the dojo.

import { type Country, greet } from './locale'
import { type PhoneCountry, PHONE_COUNTRY_CODES, phoneHint, toE164, validLocalDigits } from './phone'
import { GUARDIAN_RELATIONS } from './guardian'
import { dobProblem, isIsoDate, joinedProblem } from './member-dates'

export const MAX_CHILDREN = 5          // one sending
export const MAX_WAITING = 300         // per dojo; more = the form says to contact the dojo
export const MAX_PER_HOUR = 150        // per dojo (a new dojo's whole parents' group may answer at once)
export const NAME_MAX = 100
export const MEDICAL_MAX = 500

// No 0 / o / 1 / l / i: the code can be read out or typed from the printed page
export const CODE_CHARS = 'abcdefghjkmnpqrstuvwxyz23456789'
export const CODE_LENGTH = 8
export const validCode = (c: unknown): c is string => typeof c === 'string' && /^[a-z0-9]{8}$/.test(c)
export const joinPath = (code: string) => `/join/${code}`

export type StudentDraft = {
  full_name: string
  date_of_birth: string
  gender: string
  medical: string
  medical_none: boolean
  branch_id: string
  batch_id: string
  already_training: boolean | null     // null = not answered
  rank_id: string
  belt_since: string
  joined_on: string
}
export type JoinDraft = {
  for_self: boolean
  guardian_name: string
  guardian_relation: string
  phone_country: string
  phone: string                        // the parent's, or an adult student's own
  consent: boolean
  students: StudentDraft[]
}

export const EMPTY_STUDENT: StudentDraft = {
  full_name: '', date_of_birth: '', gender: '', medical: '', medical_none: false, branch_id: '', batch_id: '',
  already_training: null, rank_id: '', belt_since: '', joined_on: '',
}

export type JoinChoices = {
  branches: { id: string }[]
  batches: { id: string; branch_id: string }[]
  belts: { id: string }[]              // empty = grading off, belts never asked
}

export type JoinRow = {
  position: number
  for_self: boolean
  full_name: string
  date_of_birth: string
  gender: string | null
  medical_conditions: string | null
  phone: string | null
  guardian_name: string | null
  guardian_phone: string | null
  guardian_relation: string | null
  branch_id: string | null
  batch_id: string | null
  already_training: boolean
  rank_id: string | null
  belt_since: string | null
  joined_on: string | null
}

const str = (v: unknown) => (typeof v === 'string' ? v.trim() : '')
const tidy = (v: unknown) => str(v).replace(/\s+/g, ' ')

// The rows to save, or the first problem in plain words. `raw` is untrusted (a request body).
export function joinRows(raw: unknown, choices: JoinChoices, today: string): { rows: JoinRow[] } | { error: string } {
  const f = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const self = f.for_self === true
  const list = Array.isArray(f.students) ? f.students : []
  if (!list.length) return { error: "Enter the student's details" }
  if (list.length > MAX_CHILDREN || (self && list.length > 1)) return { error: `Send at most ${self ? 1 : MAX_CHILDREN} at a time` }

  const rows: JoinRow[] = []
  for (const [i, item] of list.entries()) {
    const s = (item && typeof item === 'object' ? item : {}) as Record<string, unknown>
    const who = list.length > 1 ? `Child ${i + 1}: ` : ''
    const bad = (text: string) => ({ error: who + text })
    const name = tidy(s.full_name)
    if (!name) return bad(self ? 'Enter your full name' : "Enter the child's full name")
    if (name.length > NAME_MAX) return bad('That name is too long')
    const dob = str(s.date_of_birth)
    if (!dob) return bad(self ? 'Enter your date of birth' : "Enter the child's date of birth")
    const dobBad = dobProblem(dob, today, true)
    if (dobBad) return bad(dobBad)
    const gender = str(s.gender)
    if (gender && !['Male', 'Female', 'Other'].includes(gender)) return bad('Pick a gender from the list')
    const medical = str(s.medical)
    if (s.medical_none !== true && !medical) return bad('Write any medical conditions or injuries, or tick None')
    if (medical.length > MEDICAL_MAX) return bad(`Medical conditions: at most ${MEDICAL_MAX} letters`)

    const batch = str(s.batch_id) ? choices.batches.find(b => b.id === str(s.batch_id)) : undefined
    if (str(s.batch_id) && !batch) return bad('That batch is no longer offered. Pick another, or Not sure')
    const branchId = batch?.branch_id || str(s.branch_id) || null
    if (branchId && !choices.branches.some(b => b.id === branchId)) return bad('That branch is no longer offered. Pick another, or Not sure')
    if (batch && str(s.branch_id) && str(s.branch_id) !== batch.branch_id) return bad('That batch is at another branch')

    if (typeof s.already_training !== 'boolean') return bad(self ? 'Tell us if you already train at this dojo' : 'Tell us if your child already trains at this dojo')
    const training = s.already_training
    // Belt and joining date only from someone who already trains there
    const rank = training ? str(s.rank_id) : ''
    if (rank && !choices.belts.some(b => b.id === rank)) return bad('Pick a belt from the list')
    const since = rank ? str(s.belt_since) : ''
    if (since && (!isIsoDate(since) || since > today)) return bad(`"Belt since" can't be in the future`)
    const joined = training ? str(s.joined_on) : ''
    const joinedBad = joinedProblem(joined || null, today)
    if (joinedBad) return bad(joinedBad)
    if ((since && since < dob) || (joined && joined < dob)) return bad("A date is before the date of birth. Please check")

    rows.push({
      position: i, for_self: self, full_name: name, date_of_birth: dob, gender: gender || null,
      medical_conditions: s.medical_none === true ? null : medical,
      phone: null, guardian_name: null, guardian_phone: null, guardian_relation: null,
      branch_id: branchId, batch_id: batch?.id || null,
      already_training: training, rank_id: rank || null, belt_since: since || null, joined_on: joined || null,
    })
  }

  const parent = tidy(f.guardian_name), relation = str(f.guardian_relation)
  if (!self) {
    if (!parent) return { error: 'Enter your name' }
    if (parent.length > NAME_MAX) return { error: 'That name is too long' }
    if (!(GUARDIAN_RELATIONS as readonly string[]).includes(relation)) return { error: 'Pick Mother, Father or Guardian' }
  }
  const code = str(f.phone_country) as PhoneCountry
  if (!PHONE_COUNTRY_CODES.includes(code)) return { error: 'Pick the country code of your phone number' }
  const local = validLocalDigits(code, str(f.phone))
  if (!local) return { error: `Enter your WhatsApp number (${phoneHint(code)})` }
  if (f.consent !== true) return { error: 'Tick the box to let the dojo keep these details' }

  const phone = toE164(code, local)
  return {
    rows: rows.map(r => (self ? { ...r, phone } : { ...r, guardian_name: parent, guardian_phone: phone, guardian_relation: relation })),
  }
}

// The WhatsApp text for Share: opens WhatsApp with the message ready, the dojo picks the chat
export function shareText(dojo: string, url: string, country: Country | null): string {
  return greet(null, `${dojo} keeps its student records online. Whether you already train here or are just joining, please fill in this short form, one for each family:\n${url}`, country)
}

// "Aarav", "Aarav and Diya", "Aarav, Diya and Veer"
export function namesText(names: string[]): string {
  return names.length < 2 ? names[0] || '' : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`
}
