'use client'

// One staff member's attendance (owner / partners with "Manage coaches"; 20 Dec, ROADMAP #137).
// Month calendar (green present, amber late / half day, red absent, blue leave, grey no shift; ⚠️ = away from place), the month's counts,
// tap a day to mark / correct (app/staff-day-sheet.tsx). Shifts: add (label, days, start, end, default place) and
// End (sets valid_to: the shift's history stays, nothing is deleted).

import PageNav from '@/app/page-nav'
import StaffDaySheet from '@/app/staff-day-sheet'
import { use, useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import { supabase } from '@/lib/supabase'
import { formatDate } from '@/lib/locale'
import { staffWord } from '@/lib/labels'
import { partnerWord } from '@/lib/staff-permissions'
import { monthBounds, shiftMonth, monthGrid } from '@/lib/holidays'
import {
  type StaffShift, type StaffAttendanceRow,
  localNow, shiftsOn, monthSummary, dayKind, awayDay, shiftTimeText, weekdaysText, shiftProblem, WEEKDAY_LABELS,
} from '@/lib/staff-attendance'
import { loadStaffData, loadRows, type StaffData } from '@/lib/staff-attendance-load'

const DAY_CLASS: Record<string, string> = {
  present: 'bg-green-900/70 text-green-200', late: 'bg-amber-900/70 text-amber-200', half_day: 'bg-amber-950 text-amber-300',
  leave_paid: 'bg-sky-900/70 text-sky-200', leave_unpaid: 'bg-sky-950 text-sky-300', absent: 'bg-red-900/70 text-red-200',
  upcoming: 'bg-gray-800 text-gray-300', none: 'text-gray-600',
}

export default function StaffPersonPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params)
  const router = useRouter()
  const [loading, setLoading] = useState(true)
  const [off, setOff] = useState(false)
  const [companyId, setCompanyId] = useState<string | null>(null)
  const [canManage, setCanManage] = useState(false)
  const [data, setData] = useState<StaffData | null>(null)
  const [month, setMonth] = useState('')
  const [rows, setRows] = useState<StaffAttendanceRow[]>([])
  const [openDay, setOpenDay] = useState<string | null>(null)
  const [adding, setAdding] = useState(false)
  const [form, setForm] = useState({ label: '', weekdays: [1, 2, 3, 4, 5, 6] as number[], start: '06:00', end: '11:00', place: '' })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    ;(async () => {
    const { data: { session } } = await supabase.auth.getSession()
    const user = session?.user
    if (!user) { router.push('/login'); return }
    const { data: me } = await supabase.from('profiles').select('*').eq('id', user.id).maybeSingle()
    const cid = (me as { company_id?: string | null } | null)?.company_id
    if (!cid) { router.push('/login'); return }
    setCompanyId(cid)
    const perms = (me as { staff_permissions?: Record<string, unknown> | null }).staff_permissions
    setCanManage((me as { role?: string }).role === 'company_admin' || perms?.coaches !== false)
    const { data: co } = await supabase.from('companies').select('country').eq('id', cid).maybeSingle()
    const today = localNow(((co as { country?: string } | null)?.country as 'IN') || 'IN').date
    const asked = new URLSearchParams(window.location.search).get('month')
    const m = monthBounds(asked && /^\d{4}-\d{2}-\d{2}$/.test(asked) && asked <= today ? asked : today)
    const d = await loadStaffData(cid, m.from, m.to)
    if (!d) { setOff(true); setLoading(false); return }
    setData(d); setMonth(m.from); setRows(d.rows.filter(r => r.profile_id === id)); setLoading(false)
    })()
  }, [router, id])

  async function goMonth(n: number) {
    if (!companyId) return
    const next = shiftMonth(month, n)
    const m = monthBounds(next)
    setMonth(next)
    const r = await loadRows(companyId, m.from, m.to)
    setRows((r || []).filter(x => x.profile_id === id))
  }

  if (loading) return <div className="min-h-screen bg-gray-950 text-white"><PageNav /><p className="p-6 text-sm text-gray-500">Loading…</p></div>
  const person = data?.staff.find(p => p.id === id)
  if (off || !data || !person) return (
    <div className="min-h-screen bg-gray-950 text-white"><PageNav />
      <p className="max-w-2xl mx-auto p-6 text-sm text-gray-400">{off ? 'Staff attendance is not turned on for your gym.' : 'Not a staff login of your gym.'}</p>
    </div>
  )

  const country = data.country
  const now = localNow(country)
  const summary = monthSummary(data.shifts, rows, id, month, now)
  const myShifts = data.shifts.filter(s => s.profile_id === id)
    .sort((a, b) => Number(!!a.valid_to && a.valid_to < now.date) - Number(!!b.valid_to && b.valid_to < now.date) || a.start_time.localeCompare(b.start_time))
  const activePlaces = data.places.filter(p => p.is_active)
  const placeName = (pid: string | null) => data.places.find(p => p.id === pid)?.name || ''
  const roleWord = person.role === 'coach' ? staffWord(data.businessType).one : partnerWord({ partner_word: data.partnerWord })

  async function addShift() {
    const problem = shiftProblem(form)
    if (problem) { setError(problem); return }
    setBusy(true); setError('')
    const { data: ins, error: e } = await supabase.from('staff_shifts').insert({
      company_id: companyId, profile_id: id, place_id: form.place || null, label: form.label.trim() || null,
      weekdays: [...form.weekdays].sort(), start_time: form.start, end_time: form.end, valid_from: now.date,
    }).select('*')
    setBusy(false)
    if (e || !ins?.length) { setError("Couldn't add the shift. Try again."); return }
    setData(d => (d ? { ...d, shifts: [...d.shifts, ins[0] as StaffShift] } : d))
    setAdding(false)
  }
  async function endShift(s: StaffShift) {
    if (!confirm(`End the ${shiftTimeText(s)} shift? From tomorrow it no longer counts; past days keep it.`)) return
    // Ends after today; a shift that only started today ends today
    const end = s.valid_from > now.date ? s.valid_from : now.date
    setBusy(true); setError('')
    const { data: up, error: e } = await supabase.from('staff_shifts').update({ valid_to: end }).eq('id', s.id).select('*')
    setBusy(false)
    if (e || !up?.length) { setError("Couldn't end the shift. Try again."); return }
    setData(d => (d ? { ...d, shifts: d.shifts.map(x => (x.id === s.id ? (up[0] as StaffShift) : x)) } : d))
  }

  return (
    <div data-testid="page-staff-person" className="min-h-screen bg-gray-950 text-white pb-16">
      <PageNav />
      <div className="max-w-2xl mx-auto px-4 py-4 space-y-5">
        <div>
          <button type="button" onClick={() => router.push('/company/staff')} className="text-xs text-orange-400 hover:text-orange-300">← Staff attendance</button>
          <h1 className="text-lg font-bold mt-1">{person.full_name}</h1>
          <p className="text-xs text-gray-500">{roleWord}{person.archived_at ? ' · login off' : ''}</p>
        </div>

        {/* Attendance calendar */}
        <section className="space-y-2">
          <div className="flex items-center justify-between gap-2">
            <button type="button" aria-label="Month before" onClick={() => goMonth(-1)} className="px-3 py-1.5 border border-gray-700 rounded-lg text-sm">‹</button>
            <span className="text-sm text-gray-300">{formatDate(month, country, 'monthYear')}</span>
            <button type="button" aria-label="Next month" disabled={month >= monthBounds(now.date).from} onClick={() => goMonth(1)} className="px-3 py-1.5 border border-gray-700 rounded-lg text-sm disabled:opacity-30">›</button>
          </div>
          <p data-testid="person-month-summary" className="text-xs text-gray-300">
            {summary.scheduledDays} shift days · <span className="text-green-400">{summary.present} present</span> · <span className="text-amber-300">{summary.late} late</span> · {summary.halfDays} half · <span className="text-sky-300">{summary.leavePaid + summary.leaveUnpaid} leave</span> · <span className="text-red-400">{summary.absent} absent</span>
            {summary.away > 0 && <> · <span data-testid="person-month-away" className="text-amber-300">⚠️ {summary.away} away from place</span></>}
          </p>
          <div className="grid grid-cols-7 gap-1 text-center text-[11px]">
            {WEEKDAY_LABELS.map(d => <div key={d} className="text-gray-500 py-1">{d}</div>)}
            {monthGrid(month).flat().map((day, i) => {
              if (!day) return <div key={i} />
              const dayRows = rows.filter(r => r.work_date === day)
              const kind = day > now.date ? (shiftsOn(data.shifts, id, day).length ? 'upcoming' : 'none')
                : dayKind(shiftsOn(data.shifts, id, day), dayRows, now, day)
              const away = day <= now.date && awayDay(dayRows)
              return (
                <button key={day} type="button" disabled={day > now.date || !canManage} onClick={() => setOpenDay(day)}
                  data-testid="person-day" data-kind={kind} data-away={away ? 'true' : undefined}
                  aria-label={away ? `${Number(day.slice(8))}, checked in away from the place` : undefined}
                  className={`relative rounded-lg py-2 ${DAY_CLASS[kind]} ${day === now.date ? 'ring-1 ring-orange-500' : ''} disabled:cursor-default`}>
                  {Number(day.slice(8))}
                  {away && <span aria-hidden className="absolute -top-1 -right-1 text-[10px] leading-none">⚠️</span>}
                </button>
              )
            })}
          </div>
          <p className="text-[11px] text-gray-500">Green present · amber late / half day · red absent · blue leave · grey no shift · ⚠️ checked in away from the place. Tap a day to mark or correct.</p>
        </section>

        {/* Shifts */}
        <section className="space-y-2" data-testid="person-shifts">
          <h2 className="text-xs text-gray-500 uppercase tracking-wider">Shifts</h2>
          {myShifts.length === 0 && <p className="text-sm text-gray-500">No shifts. They can still check in; Late and Absent need a shift.</p>}
          <ul className="space-y-2">
            {myShifts.map(s => {
              const ended = !!s.valid_to && s.valid_to < now.date
              return (
                <li key={s.id} className={`bg-gray-900 border border-gray-800 rounded-xl px-4 py-2.5 flex items-center justify-between gap-2 ${ended ? 'opacity-50' : ''}`}>
                  <div className="min-w-0">
                    <p className="text-sm text-white">{s.label ? s.label + ' · ' : ''}{shiftTimeText(s)}</p>
                    <p className="text-[11px] text-gray-500">{weekdaysText(s.weekdays)}{s.place_id ? ' · ' + placeName(s.place_id) : ''} · from {formatDate(s.valid_from, country, 'dayMonth')}{s.valid_to ? ` to ${formatDate(s.valid_to, country, 'dayMonth')}` : ''}</p>
                  </div>
                  {canManage && !s.valid_to && (
                    <button type="button" disabled={busy} onClick={() => endShift(s)} className="text-xs text-gray-400 hover:text-white shrink-0">End</button>
                  )}
                </li>
              )
            })}
          </ul>
          {canManage && !adding && (
            <button type="button" data-testid="add-shift" onClick={() => { setAdding(true); setError('') }} className="text-sm text-orange-400 hover:text-orange-300">+ Add shift</button>
          )}
          {adding && (
            <div className="bg-gray-900 border border-gray-800 rounded-xl px-4 py-3 space-y-2">
              <input type="text" placeholder="Label (Morning, Evening, School…)" maxLength={40} value={form.label} onChange={e => setForm({ ...form, label: e.target.value })}
                className="w-full bg-gray-800 text-white rounded-lg px-3 py-2 text-sm border border-gray-700" />
              <div className="flex flex-wrap gap-1">
                {WEEKDAY_LABELS.map((d, i) => {
                  const n = i + 1, on = form.weekdays.includes(n)
                  return (
                    <button key={d} type="button" aria-pressed={on} onClick={() => setForm({ ...form, weekdays: on ? form.weekdays.filter(x => x !== n) : [...form.weekdays, n] })}
                      className={`px-2.5 py-1 rounded-lg text-xs border ${on ? 'bg-orange-500 border-orange-500 text-white' : 'border-gray-700 text-gray-400'}`}>{d}</button>
                  )
                })}
              </div>
              <div className="flex items-center gap-2 text-xs text-gray-400">
                <input type="time" aria-label="Start" value={form.start} onChange={e => setForm({ ...form, start: e.target.value })} className="bg-gray-800 text-white rounded-lg px-2 py-1.5 text-sm border border-gray-700" />
                to
                <input type="time" aria-label="End" value={form.end} onChange={e => setForm({ ...form, end: e.target.value })} className="bg-gray-800 text-white rounded-lg px-2 py-1.5 text-sm border border-gray-700" />
              </div>
              {activePlaces.length > 0 && (
                <select aria-label="Default place" value={form.place} onChange={e => setForm({ ...form, place: e.target.value })}
                  className="w-full bg-gray-800 text-white rounded-lg px-3 py-2 text-sm border border-gray-700">
                  <option value="">Any place</option>
                  {activePlaces.map(p => <option key={p.id} value={p.id}>{p.name}{p.kind === 'school' ? ' (school)' : ''}</option>)}
                </select>
              )}
              <div className="flex gap-2">
                <button type="button" disabled={busy} onClick={addShift} data-testid="save-shift" className="flex-1 bg-orange-500 hover:bg-orange-600 text-white font-semibold py-2 rounded-lg text-sm disabled:opacity-50">Add shift</button>
                <button type="button" onClick={() => setAdding(false)} className="px-3 text-sm text-gray-400">Cancel</button>
              </div>
              <p className="text-[11px] text-gray-500">Starts today. Two or three shifts a day is fine (e.g. 6–11 am and 5–10 pm).</p>
            </div>
          )}
          {error && <p className="text-xs text-red-400">{error}</p>}
        </section>
      </div>

      {openDay && (
        <StaffDaySheet name={person.full_name} profileId={id} date={openDay} country={country} places={data.places}
          shiftsToday={shiftsOn(data.shifts, id, openDay)} rows={rows.filter(r => r.work_date === openDay)}
          onSaved={row => setRows(rs => (rs.some(r => r.id === row.id) ? rs.map(r => (r.id === row.id ? row : r)) : [...rs, row]))}
          onClose={() => setOpenDay(null)} />
      )}
    </div>
  )
}
