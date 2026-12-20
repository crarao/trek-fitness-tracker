'use client'

// "I'm here" (staff attendance, 20 Dec, ROADMAP #137): at the top of the coach / sensei home and of a partner's
// home. Shows today's shift(s), a place picker (branches, schools, other places) and Check in, which asks the
// phone for its location once and sends it to /api/staff-attendance; the server decides Verified / Far / No
// location and Late. Optional Check out. "This month" = the person's own counts (never salary).
// Reads its own data; shows nothing when the gym's Staff attendance switch is off or the tables aren't there yet.

import { useEffect, useMemo, useState } from 'react'
import { supabase } from '@/lib/supabase'
import { type Country, normalizeCountry, localDateIso } from '@/lib/locale'
import { monthBounds } from '@/lib/holidays'
import {
  type WorkPlace, type StaffShift, type StaffAttendanceRow,
  PLACE_COLUMNS, SHIFT_COLUMNS, ATTENDANCE_COLUMNS, staffAttendanceOn, localNow, shiftsOn, pickShift, dayStatus,
  monthSummary, shiftTimeText, clockText, locationChip, STATUS_TEXT, withBranches,
} from '@/lib/staff-attendance'
import { loadBranches } from '@/lib/staff-attendance-load'

const TONE: Record<string, string> = {
  green: 'text-green-400', amber: 'text-amber-300', gray: 'text-gray-400', blue: 'text-sky-300',
}

export default function StaffCheckinCard({ companyId, userId }: { companyId: string | null; userId: string | null }) {
  const [on, setOn] = useState(false)
  const [country, setCountry] = useState<Country>('IN')
  const [places, setPlaces] = useState<WorkPlace[]>([])
  const [shifts, setShifts] = useState<StaffShift[]>([])
  const [rows, setRows] = useState<StaffAttendanceRow[]>([])
  const [shiftId, setShiftId] = useState<string>('')
  const [placeId, setPlaceId] = useState<string>('')
  const [busy, setBusy] = useState<'' | 'in' | 'out' | 'locating'>('')
  const [message, setMessage] = useState<{ text: string; ok: boolean } | null>(null)
  const [, setTick] = useState(0)

  useEffect(() => {
    ;(async () => {
    if (!companyId || !userId) return
    const { data: company, error: coErr } = await supabase.from('companies').select('*').eq('id', companyId).maybeSingle()
    if (coErr || !staffAttendanceOn(company as { staff_attendance_enabled?: boolean | null } | null)) { setOn(false); return }
    const ctry = normalizeCountry((company as { country?: string | null }).country)
    const month = monthBounds(localNow(ctry).date)
    const [pl, sh, at, br] = await Promise.all([
      supabase.from('work_places').select(PLACE_COLUMNS).eq('company_id', companyId).order('created_at'),
      supabase.from('staff_shifts').select(SHIFT_COLUMNS).eq('profile_id', userId),
      supabase.from('staff_attendance').select(ATTENDANCE_COLUMNS).eq('profile_id', userId).gte('work_date', month.from).lte('work_date', month.to),
      loadBranches(companyId),
    ])
    if (pl.error || sh.error || at.error) { setOn(false); return }   // tables not there yet
    setCountry(ctry)
    setPlaces(withBranches((pl.data || []) as WorkPlace[], br))
    setShifts((sh.data || []) as StaffShift[])
    setRows((at.data || []) as StaffAttendanceRow[])
    setOn(true)
    })()
  }, [companyId, userId])
  // The states (Not in yet → Absent) follow the clock
  useEffect(() => { const t = setInterval(() => setTick(x => x + 1), 60_000); return () => clearInterval(t) }, [])

  const now = localNow(country)
  const today = now.date
  const activePlaces = places.filter(p => p.is_active)
  const todays = useMemo(() => (userId ? shiftsOn(shifts, userId, today) : []), [shifts, userId, today])
  const todayRows = rows.filter(r => r.work_date === today)
  const done = new Set(todayRows.map(r => r.shift_id).filter(Boolean) as string[])
  const suggested = pickShift(todays, done, now.minutes)

  // Defaults: the shift a check-in now belongs to, and its place
  useEffect(() => {
    if (!on) return
    setShiftId(s => (s && todays.some(x => x.id === s) && !done.has(s) ? s : suggested?.id || ''))
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [on, suggested?.id, todays.length])
  useEffect(() => {
    if (!on) return
    const sh = todays.find(s => s.id === shiftId)
    const def = sh?.place_id && activePlaces.some(p => p.id === sh.place_id) ? sh.place_id : ''
    setPlaceId(p => def || (p && activePlaces.some(x => x.id === p) ? p : activePlaces.length === 1 ? activePlaces[0].id : ''))
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [on, shiftId, places.length])

  if (!on || !userId) return null

  const lines = dayStatus(todays, todayRows, now, today)
  const summary = monthSummary(shifts, rows, userId, monthBounds(today).from, now)
  const placeName = (id: string | null) => places.find(p => p.id === id)?.name || ''
  const allShiftsDone = todays.length > 0 && !suggested
  // Without shifts: one check-in per place per day
  const alreadyHere = !shiftId && todayRows.some(r => !r.shift_id && r.place_id === (placeId || null))
  const canCheckIn = !allShiftsDone && !alreadyHere && (activePlaces.length === 0 || !!placeId)
  const openRow = todayRows.find(r => r.check_in_at && !r.check_out_at && r.source === 'self')

  async function post(body: Record<string, unknown>) {
    const res = await fetch('/api/staff-attendance', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
    const json = await res.json().catch(() => ({}))
    return { ok: res.ok, json: json as { error?: string; row?: StaffAttendanceRow } }
  }

  function readLocation(): Promise<{ lat: number; lng: number; accuracy: number } | null> {
    return new Promise(resolve => {
      if (typeof navigator === 'undefined' || !navigator.geolocation) return resolve(null)
      navigator.geolocation.getCurrentPosition(
        p => resolve({ lat: p.coords.latitude, lng: p.coords.longitude, accuracy: p.coords.accuracy }),
        () => resolve(null),
        { enableHighAccuracy: true, timeout: 12_000, maximumAge: 30_000 },
      )
    })
  }

  async function checkIn() {
    setMessage(null)
    setBusy('locating')
    const reading = await readLocation()
    setBusy('in')
    const { ok, json } = await post({ action: 'check_in', shift_id: shiftId || null, place_id: placeId || null, reading })
    setBusy('')
    if (!ok || !json.row) { setMessage({ text: json.error || "Couldn't check in. Try again.", ok: false }); return }
    setRows(r => [...r, json.row!])
    const chip = locationChip(json.row, places.find(p => p.id === json.row!.place_id))
    setMessage({ text: `Checked in ${clockText(json.row.check_in_at, country)}${json.row.place_id ? ' at ' + placeName(json.row.place_id) : ''}${chip ? ' · ' + chip.text : ''}${json.row.status === 'late' ? ' · Late' : ''}`, ok: true })
  }

  async function checkOut(id: string) {
    setBusy('out')
    const { ok, json } = await post({ action: 'check_out', id })
    setBusy('')
    if (!ok || !json.row) { setMessage({ text: json.error || "Couldn't check out. Try again.", ok: false }); return }
    setRows(r => r.map(x => (x.id === id ? json.row! : x)))
    setMessage({ text: `Checked out ${clockText(json.row.check_out_at, country)}`, ok: true })
  }

  return (
    <section data-testid="staff-checkin" className="bg-gray-900 border border-gray-800 rounded-2xl px-4 py-4 space-y-3">
      <div className="flex items-baseline justify-between gap-3">
        <h2 className="text-sm font-semibold text-white">I&apos;m here</h2>
        <span className="text-[11px] text-gray-500">{localDateIso() === today ? 'Today' : today}</span>
      </div>

      {/* Today's shifts and their state */}
      {lines.length > 0 ? (
        <ul className="space-y-1">
          {lines.map((l, i) => {
            const chip = l.row ? locationChip(l.row, places.find(p => p.id === l.row!.place_id)) : null
            return (
              <li key={l.shift?.id || l.row?.id || i} className="text-xs flex flex-wrap items-center gap-x-2 gap-y-0.5">
                <span className="text-gray-300">{l.shift ? `${l.shift.label ? l.shift.label + ' · ' : ''}${shiftTimeText(l.shift)}` : 'Check-in'}</span>
                {l.row?.check_in_at
                  ? <span className="text-gray-400">in {clockText(l.row.check_in_at, country)}{l.row.place_id ? ' at ' + placeName(l.row.place_id) : ''}{l.row.check_out_at ? ` · out ${clockText(l.row.check_out_at, country)}` : ''}</span>
                  : l.shift?.place_id ? <span className="text-gray-500">{placeName(l.shift.place_id)}</span> : null}
                <span className={l.state === 'absent' ? 'text-red-400' : l.state === 'late' ? 'text-amber-300' : l.row ? 'text-green-400' : 'text-gray-500'}>{STATUS_TEXT[l.state]}</span>
                {chip && <span className={TONE[chip.tone]}>{chip.text}</span>}
              </li>
            )
          })}
        </ul>
      ) : (
        <p className="text-xs text-gray-500">No shift today.</p>
      )}

      {!allShiftsDone && (
        <div className="space-y-2">
          {todays.filter(s => !done.has(s.id)).length > 1 && (
            <select aria-label="Shift" value={shiftId} onChange={e => setShiftId(e.target.value)}
              className="w-full bg-gray-800 text-white rounded-xl px-3 py-2 text-sm border border-gray-700">
              {todays.filter(s => !done.has(s.id)).map(s => (
                <option key={s.id} value={s.id}>{(s.label ? s.label + ' · ' : '') + shiftTimeText(s)}</option>
              ))}
            </select>
          )}
          {activePlaces.length > 0 && (
            <select aria-label="Where are you?" data-testid="checkin-place" value={placeId} onChange={e => setPlaceId(e.target.value)}
              className="w-full bg-gray-800 text-white rounded-xl px-3 py-2 text-sm border border-gray-700">
              {activePlaces.length > 1 && <option value="">Where are you?</option>}
              {activePlaces.map(p => <option key={p.id} value={p.id}>{p.name}{p.kind === 'school' ? ' (school)' : ''}</option>)}
            </select>
          )}
          <button type="button" data-testid="checkin-button" onClick={checkIn} disabled={!canCheckIn || !!busy}
            className="w-full bg-orange-500 hover:bg-orange-600 text-white font-semibold py-2.5 rounded-xl text-sm transition disabled:opacity-50">
            {busy === 'locating' ? 'Getting your location…' : busy === 'in' ? 'Checking in…' : alreadyHere ? 'Already checked in here' : 'Check in'}
          </button>
        </div>
      )}
      {openRow && (
        <button type="button" data-testid="checkout-button" onClick={() => checkOut(openRow.id)} disabled={!!busy}
          className="w-full border border-gray-700 hover:border-gray-500 text-gray-300 py-2 rounded-xl text-sm transition disabled:opacity-50">
          {busy === 'out' ? 'Checking out…' : 'Check out'}
        </button>
      )}
      {message && <p data-testid="checkin-message" className={`text-xs ${message.ok ? 'text-green-400' : 'text-red-400'}`}>{message.text}</p>}

      <p data-testid="my-month" className="text-[11px] text-gray-500 border-t border-gray-800 pt-2">
        This month: {summary.present} present · {summary.late} late · {summary.absent} absent · {summary.leavePaid + summary.leaveUnpaid} leave
      </p>
    </section>
  )
}
