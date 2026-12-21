'use client'

// One staff member, one day (staff attendance, 20 Dec): used by the Staff today board and the staff page's
// calendar. Each shift (or the day, without shifts): nothing saved → Mark present (time + place) / Leave paid /
// Leave unpaid; saved → Correct (status incl. Half day, time, place, note required). Saves through
// /api/staff-attendance; nothing is ever deleted. The original of a corrected row stays on it (original_*).

import { useState } from 'react'
import { type Country, formatDate } from '@/lib/locale'
import {
  type WorkPlace, type StaffShift, type StaffAttendanceRow, type AttendanceStatus,
  dayStatus, shiftTimeText, clockText, locationChip, timeToMinutes, localNow, STATUS_TEXT, NOTE_MAX,
} from '@/lib/staff-attendance'
import { postAttendance } from '@/lib/staff-attendance-load'

const STATUS_OPTIONS: AttendanceStatus[] = ['present', 'late', 'half_day', 'leave_paid', 'leave_unpaid']
const pad = (n: number) => String(n).padStart(2, '0')
const hhmm = (mins: number | null | undefined) => (mins == null ? '' : `${pad(Math.floor(mins / 60))}:${pad(mins % 60)}`)

export default function StaffDaySheet({ name, profileId, date, country, places, shiftsToday, rows, onSaved, onClose }: {
  name: string
  profileId: string
  date: string
  country: Country
  places: WorkPlace[]
  shiftsToday: StaffShift[]
  rows: StaffAttendanceRow[]          // this person's rows that day
  onSaved: (row: StaffAttendanceRow) => void
  onClose: () => void
}) {
  const now = localNow(country)
  const lines = dayStatus(shiftsToday, rows, now, date)
  // Without shifts and nothing saved: one line for the day
  const shown = lines.length ? lines : [{ shift: null, row: null, state: 'upcoming' as const }]
  const [open, setOpen] = useState<string | null>(null)      // key of the line being edited
  const [form, setForm] = useState<{ status: AttendanceStatus; time: string; place: string; note: string }>({ status: 'present', time: '', place: '', note: '' })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [noteMissing, setNoteMissing] = useState(false)   // Save correction tapped with no note: say so by the box
  const placeName = (id: string | null | undefined) => places.find(p => p.id === id)?.name || ''
  const activePlaces = places.filter(p => p.is_active)

  function startMark(key: string, shift: StaffShift | null) {
    const start = timeToMinutes(shift?.start_time)
    setForm({ status: 'present', time: hhmm(date === now.date ? Math.min(start ?? now.minutes, now.minutes) : start ?? 9 * 60), place: shift?.place_id || (activePlaces.length === 1 ? activePlaces[0].id : ''), note: '' })
    setError(''); setNoteMissing(false); setOpen(key)
  }
  function startCorrect(key: string, row: StaffAttendanceRow) {
    setForm({ status: row.status, time: row.check_in_at ? hhmm(localNow(country, new Date(row.check_in_at)).minutes) : '', place: row.place_id || '', note: '' })
    setError(''); setNoteMissing(false); setOpen(key)
  }

  async function save(body: Record<string, unknown>) {
    setBusy(true); setError('')
    const res = await postAttendance(body)
    setBusy(false)
    if (!res.ok || !res.row) { setError(res.error || "Couldn't save. Try again."); return }
    onSaved(res.row)
    setOpen(null)
  }

  return (
    <div className="fixed inset-0 z-50 bg-black/70 flex items-end sm:items-center justify-center" onClick={onClose}>
      <div role="dialog" aria-label={`${name}, ${date}`} data-testid="staff-day-sheet" onClick={e => e.stopPropagation()}
        className="bg-gray-900 border border-gray-700 rounded-t-2xl sm:rounded-2xl w-full max-w-md max-h-[90vh] overflow-y-auto p-5 space-y-4">
        <div className="flex items-start justify-between gap-3">
          <div>
            <p className="text-base font-semibold text-white">{name}</p>
            <p className="text-xs text-gray-400">{formatDate(date, country, 'weekday')}</p>
          </div>
          <button type="button" onClick={onClose} className="text-sm text-gray-400 hover:text-white">Close</button>
        </div>

        {shown.map((l, i) => {
          const key = l.shift?.id || l.row?.id || 'day' + i
          const chip = l.row ? locationChip(l.row, places.find(p => p.id === l.row!.place_id)) : null
          const editing = open === key
          return (
            <div key={key} className="border border-gray-800 rounded-xl p-3 space-y-2">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm">
                <span className="text-white">{l.shift ? `${l.shift.label ? l.shift.label + ' · ' : ''}${shiftTimeText(l.shift)}` : lines.length ? 'Without a shift' : 'The day'}</span>
                {(l.row || lines.length > 0) && <span className={l.state === 'absent' ? 'text-red-400' : l.state === 'late' ? 'text-amber-300' : l.row ? 'text-green-400' : 'text-gray-500'}>{STATUS_TEXT[l.state]}</span>}
              </div>
              {l.row && (
                <p className="text-xs text-gray-400">
                  {l.row.check_in_at ? `In ${clockText(l.row.check_in_at, country)}` : ''}
                  {l.row.place_id ? ` at ${placeName(l.row.place_id)}` : ''}
                  {l.row.check_out_at ? ` · out ${clockText(l.row.check_out_at, country)}` : ''}
                  {chip ? ` · ${chip.text}` : ''}
                </p>
              )}
              {l.row?.corrected_at && (
                <p className="text-[11px] text-gray-500">
                  Corrected: “{l.row.correction_note}”. Was {STATUS_TEXT[(l.row.original_status as AttendanceStatus) || l.row.status] || l.row.original_status}
                  {l.row.original_check_in_at ? ` at ${clockText(l.row.original_check_in_at, country)}` : ''}
                  {l.row.original_place_id && l.row.original_place_id !== l.row.place_id ? `, ${placeName(l.row.original_place_id)}` : ''}
                </p>
              )}

              {!editing && (
                <div className="flex flex-wrap gap-2">
                  {l.row ? (
                    <button type="button" data-testid="staff-correct" onClick={() => startCorrect(key, l.row!)}
                      className="text-xs border border-gray-700 hover:border-gray-500 text-gray-200 px-3 py-1.5 rounded-lg">Correct</button>
                  ) : (
                    <>
                      <button type="button" data-testid="staff-mark-present" onClick={() => startMark(key, l.shift)}
                        className="text-xs bg-green-900/60 border border-green-800 text-green-200 px-3 py-1.5 rounded-lg">Mark present</button>
                      <button type="button" disabled={busy} onClick={() => save({ action: 'mark', profile_id: profileId, date, status: 'leave_paid', shift_id: l.shift?.id ?? null })}
                        className="text-xs border border-sky-800 text-sky-300 px-3 py-1.5 rounded-lg">Leave (paid)</button>
                      <button type="button" disabled={busy} onClick={() => save({ action: 'mark', profile_id: profileId, date, status: 'leave_unpaid', shift_id: l.shift?.id ?? null })}
                        className="text-xs border border-gray-700 text-gray-300 px-3 py-1.5 rounded-lg">Leave (unpaid)</button>
                    </>
                  )}
                </div>
              )}

              {editing && (
                <div className="space-y-2">
                  {l.row && (
                    <select aria-label="Status" value={form.status} onChange={e => setForm({ ...form, status: e.target.value as AttendanceStatus })}
                      className="w-full bg-gray-800 text-white rounded-lg px-3 py-2 text-sm border border-gray-700">
                      {STATUS_OPTIONS.map(s => <option key={s} value={s}>{STATUS_TEXT[s]}</option>)}
                    </select>
                  )}
                  {(!l.row || !['leave_paid', 'leave_unpaid'].includes(form.status)) && (
                    <label className="flex items-center gap-2 text-xs text-gray-400">Came at
                      <input type="time" value={form.time} onChange={e => setForm({ ...form, time: e.target.value })}
                        className="bg-gray-800 text-white rounded-lg px-2 py-1.5 text-sm border border-gray-700" />
                    </label>
                  )}
                  {activePlaces.length > 0 && (
                    <select aria-label="Place" value={form.place} onChange={e => setForm({ ...form, place: e.target.value })}
                      className="w-full bg-gray-800 text-white rounded-lg px-3 py-2 text-sm border border-gray-700">
                      <option value="">No place</option>
                      {places.filter(p => p.is_active || p.id === form.place).map(p => <option key={p.id} value={p.id}>{p.name}{p.kind === 'school' ? ' (school)' : ''}</option>)}
                    </select>
                  )}
                  {l.row && (
                    <>
                      <input type="text" placeholder="Why it changed (required)" maxLength={NOTE_MAX} value={form.note} data-testid="staff-correct-note"
                        onChange={e => { setForm({ ...form, note: e.target.value }); if (e.target.value.trim()) setNoteMissing(false) }}
                        className={`w-full bg-gray-800 text-white rounded-lg px-3 py-2 text-sm border ${noteMissing ? 'border-red-500' : 'border-gray-700'}`} />
                      {noteMissing && <p className="text-xs text-red-400" data-testid="staff-note-missing">Write why it changed (e.g. &quot;Forgot to check in at the school&quot;), then Save correction.</p>}
                    </>
                  )}
                  <div className="flex gap-2">
                    <button type="button" disabled={busy} data-testid="staff-save"
                      onClick={() => l.row && !form.note.trim()
                        ? setNoteMissing(true)
                        : l.row
                        ? save({ action: 'correct', id: l.row.id, status: form.status, time: form.time || null, place_id: form.place || null, note: form.note })
                        : save({ action: 'mark', profile_id: profileId, date, status: 'present', shift_id: l.shift?.id ?? null, place_id: form.place || null, time: form.time })}
                      className="flex-1 bg-orange-500 hover:bg-orange-600 text-white font-semibold py-2 rounded-lg text-sm disabled:opacity-50">
                      {busy ? 'Saving…' : l.row ? 'Save correction' : 'Mark present'}
                    </button>
                    <button type="button" onClick={() => setOpen(null)} className="px-3 text-sm text-gray-400 hover:text-white">Cancel</button>
                  </div>
                </div>
              )}
            </div>
          )
        })}

        {/* Two or more shifts with nothing saved: leave for the whole day in one tap (one row with no shift covers them) */}
        {lines.filter(l => l.shift && !l.row).length > 1 && !open && (
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="text-gray-400">Whole day:</span>
            <button type="button" disabled={busy} data-testid="staff-day-leave" onClick={() => save({ action: 'mark', profile_id: profileId, date, status: 'leave_paid' })}
              className="border border-sky-800 text-sky-300 px-3 py-1.5 rounded-lg">Leave (paid)</button>
            <button type="button" disabled={busy} onClick={() => save({ action: 'mark', profile_id: profileId, date, status: 'leave_unpaid' })}
              className="border border-gray-700 text-gray-300 px-3 py-1.5 rounded-lg">Leave (unpaid)</button>
          </div>
        )}

        {/* A check-in without a shift (e.g. an extra visit to a school) */}
        {lines.length > 0 && date <= now.date && open !== 'extra' && (
          <button type="button" onClick={() => startMark('extra', null)} className="text-xs text-orange-400 hover:text-orange-300">+ Mark present without a shift</button>
        )}
        {open === 'extra' && (
          <div className="border border-gray-800 rounded-xl p-3 space-y-2">
            <label className="flex items-center gap-2 text-xs text-gray-400">Came at
              <input type="time" value={form.time} onChange={e => setForm({ ...form, time: e.target.value })}
                className="bg-gray-800 text-white rounded-lg px-2 py-1.5 text-sm border border-gray-700" />
            </label>
            <select aria-label="Place" value={form.place} onChange={e => setForm({ ...form, place: e.target.value })}
              className="w-full bg-gray-800 text-white rounded-lg px-3 py-2 text-sm border border-gray-700">
              <option value="">No place</option>
              {activePlaces.map(p => <option key={p.id} value={p.id}>{p.name}{p.kind === 'school' ? ' (school)' : ''}</option>)}
            </select>
            <div className="flex gap-2">
              <button type="button" disabled={busy}
                onClick={() => save({ action: 'mark', profile_id: profileId, date, status: 'present', place_id: form.place || null, time: form.time })}
                className="flex-1 bg-orange-500 hover:bg-orange-600 text-white font-semibold py-2 rounded-lg text-sm disabled:opacity-50">{busy ? 'Saving…' : 'Mark present'}</button>
              <button type="button" onClick={() => setOpen(null)} className="px-3 text-sm text-gray-400 hover:text-white">Cancel</button>
            </div>
          </div>
        )}
        {error && <p className="text-xs text-red-400">{error}</p>}
      </div>
    </div>
  )
}
