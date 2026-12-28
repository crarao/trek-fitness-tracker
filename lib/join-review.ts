// Parent form, the dojo's side (ROADMAP #146, step 2): what a waiting form says, "already in your list?", what the
// Add Student form is filled with, and the WhatsApp after it. Pure rules, no Supabase calls
// (check: scripts/check-join-review.ts). Approving = saving Add Student: /api/create-user takes the form's id and
// claims it before it makes the student, so one form can't become two students.

import { type Country, formatDate, greet } from './locale'
import { splitE164, waDigits } from './phone'
import { type GuardianFields, pickRecipient } from './guardian'
import { type Batch, batchWhen } from './batches'

export type JoinRequest = {
  id: string
  form_id: string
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
  status: 'waiting' | 'approved' | 'declined'
  created_at: string
}
export const JOIN_REQUEST_COLUMNS = 'id, form_id, position, for_self, full_name, date_of_birth, gender, medical_conditions, phone, guardian_name, guardian_phone, guardian_relation, branch_id, batch_id, already_training, rank_id, belt_since, joined_on, status, created_at'

// A form still to decide. Also one that was claimed for approving but never got its student (the server stopped half
// way): without this it would be lost. Used with .or() on join_requests.
export const TO_DECIDE = 'status.eq.waiting,and(status.eq.approved,profile_id.is.null)'

// ── Already in the list? ────────────────────────────────────────────────────

export type KnownPerson = {
  id: string
  full_name: string | null
  date_of_birth?: string | null
  phone?: string | null
  guardian_phone?: string | null
  archived_at?: string | null
}

const nameKey = (s: string | null | undefined) => (s || '').toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ').trim()
const firstWord = (s: string | null | undefined) => nameKey(s).split(' ')[0]
const phones = (p: { phone?: string | null; guardian_phone?: string | null }, home: Country | null) =>
  [p.phone, p.guardian_phone].flatMap(x => { const n = splitE164(x, home); return n ? [`${n.country === 'CA' ? 'US' : n.country}${n.local}`] : [] })
const sharePhone = (a: Parameters<typeof phones>[0], b: Parameters<typeof phones>[0], home: Country | null) => {
  const mine = phones(a, home)
  return phones(b, home).some(x => mine.includes(x))
}

// The same child: same first name and (same phone or same date of birth), or the same full name with no other date of
// birth on record. Two children with one name but different birthdays and phones are two children.
export function looksSame(form: KnownPerson, person: KnownPerson, home: Country | null): boolean {
  const first = firstWord(form.full_name)
  if (!first || first !== firstWord(person.full_name)) return false
  if (sharePhone(form, person, home)) return true
  if (form.date_of_birth && person.date_of_birth) return form.date_of_birth === person.date_of_birth
  return nameKey(form.full_name) === nameKey(person.full_name)
}

// same: probably this child (active ones first). family: another child on the same phone, likely a brother / sister.
export function matches<P extends KnownPerson>(form: KnownPerson, people: P[], home: Country | null): { same: P[]; family: P[] } {
  const same = people.filter(p => p.id !== form.id && looksSame(form, p, home))
    .sort((a, b) => Number(!!a.archived_at) - Number(!!b.archived_at))
  const family = people.filter(p => p.id !== form.id && !p.archived_at && !same.includes(p) && sharePhone(form, p, home))
  return { same, family }
}

// ── Add Student, filled in ──────────────────────────────────────────────────

// Batch, plan and amount of the last student added from a form (this phone), so a whole class goes quickly
export type LastAdded = { branch_id: string; batch_id: string; plan_type: string; amount: string }

export type Prefill = {
  full_name: string; date_of_birth: string; gender: string; medical_conditions: string
  child: boolean; phone: string; phone_country: string
  guardian_name: string; guardian_phone: string; guardian_phone_country: string; guardian_relation: string
  branch_id: string; batch_id: string
  rank_id: string; belt_since: string | null; joined_on: string | null
  plan_type?: string; amount_paid?: string
}

export function prefill(r: JoinRequest, opts: {
  home: Country | null
  branches: { id: string; is_archived: boolean }[]
  batches: Pick<Batch, 'id' | 'branch_id' | 'is_archived'>[]
  rankIds: string[]            // belts that can be picked now
  last: LastAdded | null
}): { fields: Prefill; usedLast: string[] } {
  const own = splitE164(r.phone, opts.home), parent = splitE164(r.guardian_phone, opts.home)
  const openBranch = (id: string | null) => !!id && opts.branches.some(b => b.id === id && !b.is_archived)
  const openBatch = (id: string | null) => opts.batches.find(b => b.id === id && !b.is_archived && openBranch(b.branch_id))
  const usedLast: string[] = []

  // The parent's batch; else the last one used, unless the parent picked another branch
  let branch = openBranch(r.branch_id) ? r.branch_id! : ''
  let batch = openBatch(r.batch_id)
  if (!batch && opts.last) {
    const b = openBatch(opts.last.batch_id)
    if (b && (!branch || b.branch_id === branch)) { batch = b; usedLast.push('batch') }
  }
  if (batch) branch = batch.branch_id

  const rank = r.rank_id && opts.rankIds.includes(r.rank_id) ? r.rank_id : ''
  const plan = opts.last?.plan_type || '', amount = opts.last?.amount || ''
  if (plan && amount) usedLast.push('plan', 'amount')
  return {
    usedLast,
    fields: {
      full_name: r.full_name, date_of_birth: r.date_of_birth, gender: r.gender || '', medical_conditions: r.medical_conditions || '',
      child: !r.for_self,
      phone: own?.local ?? r.phone ?? '', phone_country: own?.country ?? '',
      guardian_name: r.guardian_name || '', guardian_phone: parent?.local ?? r.guardian_phone ?? '', guardian_phone_country: parent?.country ?? '',
      guardian_relation: r.guardian_relation || 'Mother',
      branch_id: branch, batch_id: batch?.id || '',
      rank_id: rank,
      // null = the form's own default (the fee's start date): right for a new student. Someone who already trains
      // there and gave no date: left empty, never a made-up one.
      belt_since: r.belt_since ?? (r.already_training ? '' : null),
      joined_on: r.joined_on ?? (r.already_training ? '' : null),
      ...(plan && amount ? { plan_type: plan, amount_paid: amount } : {}),
    },
  }
}

// "Parent says: already trains here · Yellow – 8th kyu since 3 Mar 2025 · joined 5 Jan 2024", or "new to the dojo"
export function trainingText(r: Pick<JoinRequest, 'already_training' | 'belt_since' | 'joined_on'>, belt: string, country: Country | null): string {
  if (!r.already_training) return 'New to the dojo'
  const day = (iso: string) => formatDate(iso, country, 'medium')
  return ['Already trains here',
    belt ? `${belt}${r.belt_since ? ` since ${day(r.belt_since)}` : ''}` : '',
    r.joined_on ? `joined ${day(r.joined_on)}` : ''].filter(Boolean).join(' · ')
}

// ── After it: tell the parent ───────────────────────────────────────────────

export function addedMessage(opts: {
  person: GuardianFields
  dojo: string
  batch: Pick<Batch, 'name' | 'days' | 'start_time' | 'end_time'> | null
  country: Country | null
}): { url: string; text: string; hasNumber: boolean } {
  const { phone, toParent } = pickRecipient(opts.person, raw => waDigits(raw, opts.country))
  const first = (s: string | null | undefined) => (s || '').trim().split(/\s+/)[0]
  const when = opts.batch ? batchWhen(opts.batch, opts.country) : ''
  const text = greet(first(toParent ? opts.person.guardian_name : opts.person.full_name),
    `${toParent ? `${first(opts.person.full_name)} is` : 'you are'} now added at ${opts.dojo}.${opts.batch ? `\nBatch: ${opts.batch.name}${when ? ` (${when})` : ''}` : ''}\nSee you in class! 🥋`, opts.country)
  return { url: `https://wa.me/${phone ?? ''}?text=${encodeURIComponent(text)}`, text, hasNumber: !!phone }
}
