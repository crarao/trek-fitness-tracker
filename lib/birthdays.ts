// Birthday wishes on the dojo home (2 Jan 2027, ROADMAP #157). Check: scripts/check-birthdays.ts
// Who has a birthday today or in the next 7 days, and the WhatsApp wish. Nothing is ever sent by itself: the owner or a
// manager taps the button, WhatsApp opens with the message ready, and they press Send there. Nothing is saved.
// Pure helpers, no Supabase calls. Dates are 'YYYY-MM-DD'; "today" = the company's own date
// (localNow in lib/staff-attendance.ts), never the UTC date.

import { type Country, greet } from './locale'
import { type GuardianFields, reminderRecipient } from './guardian'
import { isIsoDate } from './member-dates'
import { waLink } from './send-run'

export type BirthdayStudent = GuardianFields & {
  id: string
  full_name: string
  date_of_birth?: string | null
  archived_at?: string | null
}

const isLeap = (y: number) => (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0

// The day the birthday falls on in a year; 29 February = 28 February when the year isn't a leap year
function birthdayIn(dob: string, year: number): string {
  const day = dob.slice(5, 10)
  return `${year}-${day === '02-29' && !isLeap(year) ? '02-28' : day}`
}

const addDays = (date: string, n: number) => {
  const [y, m, d] = date.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10)
}

// The age reached on this year's birthday. Years apart, not yearsBetween (lib/member-dates.ts): that one counts a
// 29 February birthday from 1 March, which is a year short on the 28th
export function turningAge(dob: string, date: string): number {
  return Number(date.slice(0, 4)) - Number(dob.slice(0, 4))
}

// Students whose birthday is on that date, by name. Archived students, no (or an unreadable) date of birth, and a baby's
// day of birth are left out; students on hold are included.
export function birthdaysOn<S extends BirthdayStudent>(students: S[], date: string): S[] {
  return students.filter(s => {
    const dob = (s.date_of_birth || '').slice(0, 10)
    return !s.archived_at && isIsoDate(dob) && turningAge(dob, date) >= 1 && birthdayIn(dob, Number(date.slice(0, 4))) === date
  }).sort((a, b) => a.full_name.localeCompare(b.full_name))
}

// The days after today (today not counted), soonest first. Works across a year end.
export function upcomingBirthdays<S extends BirthdayStudent>(students: S[], today: string, days = 7): { student: S; date: string }[] {
  return Array.from({ length: days }, (_, i) => addDays(today, i + 1))
    .flatMap(date => birthdaysOn(students, date).map(student => ({ student, date })))
}

// The wish. Never the age. The parent when they have a WhatsApp number, else the student (the same rule as fee reminders).
// To a student outside India the greeting already says the name, so it isn't repeated.
export function birthdayText(student: BirthdayStudent, dojoName: string, country: Country | null): string {
  const to = reminderRecipient(student, country)
  const first = student.full_name.trim().split(/\s+/)[0] || ''
  const dojo = dojoName.trim()
  const rest = to.toParent
    ? `wishing ${first} a very happy birthday from all of us at ${dojo}! 🥋🎂`
    : `happy birthday${(country ?? 'IN') === 'IN' && first ? `, ${first}` : ''}! Best wishes from all of us at ${dojo}. 🥋🎂`
  return greet(to.greetName, rest, country)
}

// The chat the button opens; null = no WhatsApp number
export function birthdayUrl(student: BirthdayStudent, dojoName: string, country: Country | null): string | null {
  const to = reminderRecipient(student, country)
  return to.waDigits ? waLink(to.waDigits, birthdayText(student, dojoName, country)) : null
}
