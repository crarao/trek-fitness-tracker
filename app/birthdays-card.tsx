'use client'

// Birthdays card on the dojo home (2 Jan 2027, ROADMAP #157; rules in lib/birthdays.ts). Owner and managers.
// Today: one row per student with "Wish on WhatsApp" (opens the chat with the wish ready; they press Send there).
// A tick shows which chats were opened today on this phone (lib/day-ticks.ts). With 2 or more today, Send to all walks
// through them one chat at a time (the run and its bar live in app/company/dojo-home.tsx). Next 7 days: names only, no button.
// Hidden when nobody has a birthday today or in the next 7 days.

import { type Country, formatDate } from '@/lib/locale'
import { type BeltRank, beltsById } from '@/lib/belts'
import { type BirthdayStudent, birthdayUrl, birthdaysOn, turningAge, upcomingBirthdays } from '@/lib/birthdays'
import { localNow } from '@/lib/staff-attendance'
import BeltChip from '@/app/belt-chip'

type Student = BirthdayStudent & { current_rank_id?: string | null }

export default function BirthdaysCard({ students, now, companyName, country, beltRanks, onOpen, opened, onWish, onSendAll }: {
  students: Student[]          // the branch shown, active (on hold included)
  now: Date                    // the dojo home's clock: the card moves on at midnight
  companyName: string
  country: Country
  beltRanks: BeltRank[] | null // null = belt grading off: no belts
  onOpen: (id: string) => void
  opened: Set<string>          // chats opened today on this phone
  onWish: (id: string) => void // opens the chat
  onSendAll: ((ids: string[]) => void) | null   // null = a run is open
}) {
  const today = localNow(country, now).date
  const birthdays = birthdaysOn(students, today)
  const upcoming = upcomingBirthdays(students, today)
  if (!birthdays.length && !upcoming.length) return null
  const belts = beltRanks ? beltsById(beltRanks) : null

  const sendable = birthdays.filter(s => birthdayUrl(s, companyName, country))
  const todo = sendable.filter(s => !opened.has(s.id)).map(s => s.id)

  return (
    <div className="px-4 sm:px-8 pt-3">
      <div className="bg-gray-900 border border-gray-800 rounded-2xl p-4" data-testid="birthdays-card">
        <h2 className="text-sm font-semibold text-white mb-1">Birthdays</h2>
        {birthdays.length > 0 && (
          <>
            <div className="flex items-center justify-between gap-3">
              <p className="text-xs text-gray-500 uppercase tracking-wider">Today</p>
              {onSendAll && sendable.length >= 2 && todo.length > 0 && (
                <button type="button" data-testid="birthdays-send-all" onClick={() => onSendAll(todo)}
                  className="min-h-[44px] px-3 flex-shrink-0 rounded-xl bg-green-600 hover:bg-green-500 text-white text-xs font-semibold">
                  Send to all ({todo.length})
                </button>
              )}
            </div>
            <ul className="divide-y divide-gray-800">
              {birthdays.map(s => {
                const done = opened.has(s.id)
                return (
                  <li key={s.id} data-testid="birthday-row" data-name={s.full_name} className="flex items-center gap-3 py-2">
                    <span className={`w-5 text-center text-sm flex-shrink-0 ${done ? 'text-green-400' : ''}`}>
                      {done ? <span role="img" aria-label="Opened">✓</span> : <span aria-hidden="true">🎂</span>}
                    </span>
                    <button type="button" data-nav onClick={() => onOpen(s.id)} className="flex-1 min-w-0 min-h-[44px] text-left">
                      <span className="block text-sm text-white truncate">{s.full_name}</span>
                      <span className="flex items-center gap-2 text-xs text-gray-400">
                        turns {turningAge(s.date_of_birth!, today)}
                        {belts && <BeltChip rank={belts[s.current_rank_id || '']} />}
                      </span>
                    </button>
                    {birthdayUrl(s, companyName, country) ? (
                      <button type="button" data-testid="birthday-wish" onClick={() => onWish(s.id)} aria-label={`Wish ${s.full_name} on WhatsApp`}
                        className={`min-h-[44px] px-3 flex-shrink-0 rounded-xl border text-xs font-semibold ${done ? 'border-gray-700 text-gray-300 hover:bg-gray-800' : 'border-green-700 text-green-400 hover:bg-green-900/30'}`}>
                        Wish on WhatsApp
                      </button>
                    ) : <span className="text-xs text-gray-500 flex-shrink-0">No phone number</span>}
                  </li>
                )
              })}
            </ul>
          </>
        )}
        {upcoming.length > 0 && (
          <div className={birthdays.length ? 'mt-3' : ''}>
            <p className="text-xs text-gray-500 uppercase tracking-wider">Next 7 days</p>
            <ul className="mt-1 space-y-1">
              {upcoming.map(({ student, date }) => (
                <li key={student.id} data-testid="birthday-soon" data-name={student.full_name} className="text-sm text-gray-300">
                  {student.full_name} · {formatDate(date, country, 'weekday')} · turns {turningAge(student.date_of_birth!, date)}
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </div>
  )
}
