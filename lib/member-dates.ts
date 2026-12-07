// Joined on, date of birth and left on (7 Dec 2026, supabase/migrations/20261207120000_joined_dob_left.sql).
// Check: scripts/check-member-dates.ts
//
// Two different dates, never mixed up:
//   joinedOn(p)      → shown to people (header, profile, list): profiles.joined_on, else the record date.
//   trackingSince(p) → what attendance "missed" counts, "Not seen" and report month lists count from:
//                      profiles.created_at, the day the record was entered. A student who joined in 2023 but was
//                      entered today must not show months of missed classes from before the dojo used CoachBoard.
// Age is always read through ageOf: worked out from date_of_birth when set, else the typed age.

export type DatedPerson = {
  joined_on?: string | null
  created_at?: string | null
  date_of_birth?: string | null
  age?: number | null
  left_on?: string | null
}

const ISO = /^\d{4}-\d{2}-\d{2}$/

// A real calendar date as YYYY-MM-DD (rejects 2026-02-30)
export function isIsoDate(value: unknown): value is string {
  if (typeof value !== 'string' || !ISO.test(value)) return false
  const [y, m, d] = value.split('-').map(Number)
  const dt = new Date(Date.UTC(y, m - 1, d))
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d
}

// Joined on, for display: joined_on, else the day the record was entered
export function joinedOn(p: DatedPerson | null | undefined): string | null {
  if (!p) return null
  return p.joined_on || (p.created_at ? p.created_at.slice(0, 10) : null) || null
}

// The tracking start (attendance missed counts, Not seen, report months): always the record date
export function trackingSince(p: DatedPerson | null | undefined): string | null {
  return p?.created_at ?? null
}

// Full years between a birth date and today (both YYYY-MM-DD). A 29 Feb birthday counts from 1 Mar in other years.
export function yearsBetween(dob: string, today: string): number | null {
  if (!isIsoDate(dob) || !isIsoDate(today) || dob > today) return null
  const [by, bm, bd] = dob.split('-').map(Number)
  const [ty, tm, td] = today.split('-').map(Number)
  let years = ty - by
  if (tm < bm || (tm === bm && td < bd)) years--
  return years
}

// Age: from date_of_birth when set, else the typed age, else null
export function ageOf(p: DatedPerson | null | undefined, today: string): number | null {
  if (!p) return null
  if (p.date_of_birth) {
    const y = yearsBetween(p.date_of_birth.slice(0, 10), today)
    if (y !== null) return y
  }
  return typeof p.age === 'number' ? p.age : null
}

// "8 yrs", "1 yr", "under 1 yr"
export function ageText(age: number | null | undefined): string {
  if (age === null || age === undefined) return ''
  if (age < 1) return 'under 1 yr'
  return `${age} ${age === 1 ? 'yr' : 'yrs'}`
}

// The date `years` years before today (YYYY-MM-DD); 29 Feb becomes 28 Feb in a non-leap year
export function yearsBefore(today: string, years: number): string {
  const [y, m, d] = today.split('-').map(Number)
  const ty = y - years
  const last = new Date(Date.UTC(ty, m, 0)).getUTCDate()
  return `${ty}-${String(m).padStart(2, '0')}-${String(Math.min(d, last)).padStart(2, '0')}`
}

export const MAX_AGE_YEARS = 100

// Date of birth: null = fine. required = dojos (Add and Edit).
export function dobProblem(dob: string | null | undefined, today: string, required: boolean): string | null {
  if (!dob) return required ? "Enter the student's date of birth" : null
  if (!isIsoDate(dob)) return 'Enter a valid date of birth'
  if (dob > today) return "Date of birth can't be in the future"
  if (dob < yearsBefore(today, MAX_AGE_YEARS)) return `Date of birth can't be more than ${MAX_AGE_YEARS} years ago`
  return null
}

// Joined on: optional, not in the future
export function joinedProblem(joined: string | null | undefined, today: string): string | null {
  if (!joined) return null
  if (!isIsoDate(joined)) return 'Enter a valid "Joined on" date'
  if (joined > today) return '"Joined on" can\'t be in the future'
  return null
}

// Left on: required for a past member, not before Joined on, not in the future
export function leftProblem(left: string | null | undefined, joined: string | null | undefined, today: string, required: boolean): string | null {
  if (!left) return required ? 'Enter the date they left' : null
  if (!isIsoDate(left)) return 'Enter a valid "Left on" date'
  if (left > today) return '"Left on" can\'t be in the future'
  if (joined && isIsoDate(joined) && left < joined) return '"Left on" can\'t be before "Joined on"'
  return null
}

// Belt since earlier than Joined on: a soft note (a transfer from another dojo), never blocks saving
export function beltBeforeJoining(beltSince: string | null | undefined, joined: string | null | undefined): boolean {
  return !!beltSince && !!joined && isIsoDate(beltSince) && isIsoDate(joined) && beltSince < joined
}
export const BELT_BEFORE_JOINING_NOTE = 'Belt from before joining — transfer?'

// Server-side "today" that never refuses today's date anywhere: the date at UTC+14 (the furthest-ahead timezone)
export function latestTodayIso(now: Date = new Date()): string {
  return new Date(now.getTime() + 14 * 3600000).toISOString().slice(0, 10)
}
