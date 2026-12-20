'use client'

// Staff attendance (owner / partners with "Manage coaches"; 20 Dec, ROADMAP #137; rules lib/staff-attendance.ts).
// Tabs: Today (the board: one row per staff login, shift, check-in time + place + location chip, status; tap a
// row to mark / correct; any past day), Month (counts per person + CSV), Schools (visits per school, expected vs
// missed + CSV: "did the sensei go to the school") and Places (branches, schools, other places; location + radius).
// Absent is never stored: a shift that has ended with no check-in shows as Absent. Nothing is ever deleted.

import PageNav from '@/app/page-nav'
import StaffDaySheet from '@/app/staff-day-sheet'
import { StaffAvatar } from '@/app/staff-photo'
import { useEffect, useMemo, useState } from 'react'
import { useRouter } from 'next/navigation'
import { supabase } from '@/lib/supabase'
import { formatDate } from '@/lib/locale'
import { staffWord, isDojo } from '@/lib/labels'
import { partnerWord } from '@/lib/staff-permissions'
import { monthBounds, shiftMonth } from '@/lib/holidays'
import {
  type WorkPlace, type StaffAttendanceRow, type PlaceKind,
  localNow, shiftsOn, dayStatus, monthSummary, schoolVisits, shiftTimeText, clockText, locationChip, parseLocation,
  addDays, toCsv, downloadCsv, distanceText, STATUS_TEXT, DEFAULT_RADIUS_M, awayDay,
} from '@/lib/staff-attendance'
import { loadStaffData, loadRows, staffForDay, type StaffData, type StaffPerson } from '@/lib/staff-attendance-load'

type Tab = 'today' | 'month' | 'schools' | 'places'
const TONE: Record<string, string> = { green: 'text-green-400', amber: 'text-amber-300', gray: 'text-gray-500', blue: 'text-sky-300' }
const STATE_TONE: Record<string, string> = {
  present: 'text-green-400', late: 'text-amber-300', half_day: 'text-amber-200', leave_paid: 'text-sky-300',
  leave_unpaid: 'text-sky-300', absent: 'text-red-400', upcoming: 'text-gray-500', not_in: 'text-gray-400',
}

export default function StaffAttendancePage() {
  const router = useRouter()
  const [loading, setLoading] = useState(true)
  const [off, setOff] = useState(false)
  const [companyId, setCompanyId] = useState<string | null>(null)
  const [canManage, setCanManage] = useState(false)
  const [data, setData] = useState<StaffData | null>(null)
  const [tab, setTab] = useState<Tab>('today')
  const [date, setDate] = useState('')
  const [month, setMonth] = useState('')
  const [rows, setRows] = useState<StaffAttendanceRow[]>([])     // rows of the month shown (today's month for Today)
  const [rowsMonth, setRowsMonth] = useState('')                // the month `rows` holds
  const [rowsBusy, setRowsBusy] = useState(false)
  const [sheet, setSheet] = useState<StaffPerson | null>(null)
  const [, setTick] = useState(0)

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
    // Today in the company's time zone needs the country: read the company first, then the month around it
    const { data: co } = await supabase.from('companies').select('country').eq('id', cid).maybeSingle()
    const { date: today } = localNow(((co as { country?: string } | null)?.country as 'IN') || 'IN')
    const q = new URLSearchParams(window.location.search)
    const asked = q.get('date')
    const startDate = asked && /^\d{4}-\d{2}-\d{2}$/.test(asked) && asked <= today ? asked : today
    const askedTab = q.get('tab')
    if (askedTab === 'month' || askedTab === 'schools' || askedTab === 'places') setTab(askedTab)
    const m = monthBounds(startDate)
    const d = await loadStaffData(cid, m.from, m.to)
    if (!d) { setOff(true); setLoading(false); return }
    setData(d)
    setDate(startDate)
    setMonth(m.from)
    setRows(d.rows)
    setRowsMonth(m.from)
    setLoading(false)
    // Branches added since: give each a place (owner / partners may add places; a failure changes nothing)
    const br = await supabase.from('branches').select('id, name, address, is_archived').eq('company_id', cid)
    if (!br.error) {
      const missing = (br.data || []).filter(b => !b.is_archived && !d.places.some(p => p.branch_id === b.id))
      if (missing.length) {
        const ins = await supabase.from('work_places').insert(missing.map(b => ({
          company_id: cid, name: String(b.name).slice(0, 80), kind: 'branch', branch_id: b.id, address: b.address ?? null, created_by: user.id,
        }))).select('*')
        if (!ins.error && ins.data) setData(x => (x ? { ...x, places: [...x.places, ...(ins.data as WorkPlace[])] } : x))
      }
    }
    })()
  }, [router])
  useEffect(() => { const t = setInterval(() => setTick(x => x + 1), 60_000); return () => clearInterval(t) }, [])

  // The rows loaded follow the board's day (Today tab) or the month picker (Month / Schools)
  const wantMonth = tab === 'today' ? (date ? monthBounds(date).from : '') : month
  useEffect(() => {
    if (!data || !companyId || !wantMonth || !rowsMonth || wantMonth === rowsMonth) return
    const m = monthBounds(wantMonth)
    setRowsBusy(true)
    loadRows(companyId, m.from, m.to).then(r => { setRows(r || []); setRowsMonth(wantMonth); setRowsBusy(false) })
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wantMonth, data, companyId])

  const country = data?.country || 'IN'
  const now = localNow(country)
  const dojo = isDojo(data?.businessType)
  const roleWord = (p: StaffPerson) => (p.role === 'coach' ? staffWord(data?.businessType).one : partnerWord({ partner_word: data?.partnerWord }))

  const dayRows = useMemo(() => rows.filter(r => r.work_date === date), [rows, date])
  const people = data ? staffForDay(data, dayRows) : []
  const board = people.map(p => {
    const todays = shiftsOn(data!.shifts, p.id, date)
    const mine = dayRows.filter(r => r.profile_id === p.id)
    return { person: p, lines: dayStatus(todays, mine, now, date), todays, mine }
  })
  const counts = board.reduce((c, b) => {
    const states = b.lines.map(l => l.state)
    if (states.some(s => s === 'present' || s === 'late' || s === 'half_day')) c.in++
    if (states.includes('late')) c.late++
    if (states.includes('absent') && !states.some(s => s === 'present' || s === 'late' || s === 'half_day')) c.absent++
    if (states.some(s => s === 'leave_paid' || s === 'leave_unpaid')) c.leave++
    if (awayDay(b.mine)) c.away++
    return c
  }, { in: 0, late: 0, absent: 0, leave: 0, away: 0 })

  const placeName = (id: string | null | undefined) => data?.places.find(p => p.id === id)?.name || ''
  const nameOf = (id: string) => data?.staff.find(p => p.id === id)?.full_name || 'Staff'

  function onSaved(row: StaffAttendanceRow) {
    setRows(rs => (rs.some(r => r.id === row.id) ? rs.map(r => (r.id === row.id ? row : r)) : [...rs, row]))
  }

  if (loading) return (
    <div className="min-h-screen bg-gray-950 text-white"><PageNav /><p className="p-6 text-sm text-gray-500">Loading…</p></div>
  )
  if (off || !data) return (
    <div className="min-h-screen bg-gray-950 text-white"><PageNav />
      <div className="max-w-2xl mx-auto p-6 text-sm text-gray-400" data-testid="page-staff-off">
        Staff attendance is not turned on for your gym. Ask CoachBoard to switch it on.
      </div>
    </div>
  )

  // ---- Month tab numbers ----
  const monthPeople = data.staff.filter(p => !p.archived_at || rows.some(r => r.profile_id === p.id))
  const monthLines = monthPeople.map(p => ({ person: p, s: monthSummary(data.shifts, rows, p.id, month || monthBounds(date).from, now) }))
  const schoolRep = schoolVisits(data.places, data.shifts, rows, month || monthBounds(date).from, now)

  function exportMonth() {
    const m = month || monthBounds(date).from
    const out: (string | number)[][] = [['Name', 'Role', 'Scheduled days', 'Present', 'Late', 'Half days', 'Leave (paid)', 'Leave (unpaid)', 'Absent', 'Days without a shift', 'Days away from place']]
    for (const l of monthLines) out.push([l.person.full_name, roleWord(l.person), l.s.scheduledDays, l.s.present, l.s.late, l.s.halfDays, l.s.leavePaid, l.s.leaveUnpaid, l.s.absent, l.s.extra, l.s.away])
    out.push([])
    out.push(['Date', 'Name', 'Shift', 'Status', 'Check in', 'Check out', 'Place', 'Location', 'Marked by', 'Correction note'])
    for (const r of [...rows].sort((a, b) => a.work_date.localeCompare(b.work_date) || nameOf(a.profile_id).localeCompare(nameOf(b.profile_id)))) {
      const sh = data!.shifts.find(s => s.id === r.shift_id)
      const chip = locationChip(r, data!.places.find(p => p.id === r.place_id))
      out.push([r.work_date, nameOf(r.profile_id), sh ? `${sh.label ? sh.label + ' ' : ''}${shiftTimeText(sh)}` : '', STATUS_TEXT[r.status],
        clockText(r.check_in_at, country), clockText(r.check_out_at, country), placeName(r.place_id), chip?.text.replace(/^[^A-Za-z0-9]+/, '') || '',
        r.source === 'owner' ? 'Owner' : 'Self', r.correction_note || ''])
    }
    downloadCsv(`staff-attendance-${m.slice(0, 7)}.csv`, toCsv(out))
  }
  function exportSchools() {
    const m = month || monthBounds(date).from
    const out: (string | number)[][] = [['School', 'Date', 'Name', 'Check in', 'Location', 'Visit']]
    for (const s of schoolRep) {
      for (const v of s.visits) {
        const chip = locationChip(v.row, s.place)
        out.push([s.place.name, v.date, nameOf(v.profileId), clockText(v.row.check_in_at, country), chip?.text.replace(/^[^A-Za-z0-9]+/, '') || '', 'Visited'])
      }
      for (const x of s.missed) out.push([s.place.name, x.date, nameOf(x.profileId), '', '', 'Missed'])
    }
    downloadCsv(`school-visits-${m.slice(0, 7)}.csv`, toCsv(out))
  }

  return (
    <div data-testid="page-staff" className="min-h-screen bg-gray-950 text-white pb-16">
      <PageNav />
      <div className="max-w-3xl mx-auto px-4 py-4 space-y-4">
        <div>
          <h1 className="text-lg font-bold">Staff attendance</h1>
          <p className="text-xs text-gray-500">{data.companyName} · late after {data.grace} min</p>
        </div>
        <div className="flex gap-1 bg-gray-900 border border-gray-800 rounded-xl p-1 text-sm" role="tablist">
          {([['today', 'Today'], ['month', 'Month'], ['schools', 'Schools'], ['places', 'Places']] as [Tab, string][]).map(([k, label]) => (
            <button key={k} type="button" role="tab" aria-selected={tab === k} data-testid={`staff-tab-${k}`} onClick={() => { setTab(k); if (!month) setMonth(monthBounds(date).from) }}
              className={`flex-1 py-1.5 rounded-lg ${tab === k ? 'bg-gray-700 text-white' : 'text-gray-400 hover:text-white'}`}>{label}</button>
          ))}
        </div>

        {tab === 'today' && (
          <section className="space-y-3">
            <div className="flex items-center justify-between gap-2">
              <button type="button" aria-label="Day before" onClick={() => setDate(addDays(date, -1))} className="px-3 py-1.5 border border-gray-700 rounded-lg text-sm">‹</button>
              <label className="text-sm text-gray-300 flex items-center gap-2">
                <span>{date === now.date ? 'Today · ' : ''}{formatDate(date, country, 'weekday')}</span>
                <input type="date" aria-label="Pick a day" value={date} max={now.date} onChange={e => e.target.value && setDate(e.target.value <= now.date ? e.target.value : now.date)}
                  className="bg-gray-800 border border-gray-700 rounded-lg px-2 py-1 text-xs" />
              </label>
              <button type="button" aria-label="Next day" disabled={date >= now.date} onClick={() => setDate(addDays(date, 1))} className="px-3 py-1.5 border border-gray-700 rounded-lg text-sm disabled:opacity-30">›</button>
            </div>
            <p data-testid="staff-board-counts" className="text-sm text-gray-300">
              <span className="text-green-400">{counts.in} checked in</span> · <span className="text-amber-300">{counts.late} late</span> · <span className="text-red-400">{counts.absent} absent</span>{date === now.date ? ' so far' : ''} · <span className="text-sky-300">{counts.leave} on leave</span>
              {counts.away > 0 && <> · <span data-testid="staff-board-away" className="text-amber-300">⚠️ {counts.away} away from place</span></>}
            </p>
            {rowsBusy && <p className="text-xs text-gray-500">Loading…</p>}
            {board.length === 0 ? (
              <p className="text-sm text-gray-500 bg-gray-900 border border-gray-800 rounded-2xl px-4 py-3">No staff logins yet.</p>
            ) : (
              <ul className="space-y-2">
                {board.map(b => (
                  <li key={b.person.id}>
                    <div data-testid="staff-board-row" className="bg-gray-900 border border-gray-800 rounded-2xl px-4 py-3 flex gap-3">
                      {data.staffPhotos && b.person.photo_url ? <StaffAvatar url={b.person.photo_url} name={b.person.full_name} size="sm" /> : null}
                      <div className="flex-1 min-w-0">
                        <div className="flex items-baseline justify-between gap-2">
                          <button type="button" onClick={() => router.push(`/company/staff/${b.person.id}`)} className="text-sm font-medium text-white truncate hover:underline text-left">
                            {b.person.full_name || 'Staff'}
                          </button>
                          <span className="text-[11px] text-gray-500 shrink-0">{roleWord(b.person)}{b.person.archived_at ? ' · off' : ''}</span>
                        </div>
                        {b.lines.length === 0 ? (
                          <p className="text-xs text-gray-500">No shift</p>
                        ) : (
                          <ul className="mt-1 space-y-0.5">
                            {b.lines.map((l, i) => {
                              const chip = l.row ? locationChip(l.row, data.places.find(p => p.id === l.row!.place_id)) : null
                              return (
                                <li key={l.shift?.id || l.row?.id || i} className="text-xs flex flex-wrap gap-x-2">
                                  <span className="text-gray-400">{l.shift ? `${l.shift.label ? l.shift.label + ' ' : ''}${shiftTimeText(l.shift)}` : 'No shift'}</span>
                                  {l.row?.check_in_at && <span className="text-gray-300">{clockText(l.row.check_in_at, country)}{l.row.place_id ? ' · ' + placeName(l.row.place_id) : ''}</span>}
                                  {!l.row && l.shift?.place_id && <span className="text-gray-500">{placeName(l.shift.place_id)}</span>}
                                  <span className={STATE_TONE[l.state]}>{STATUS_TEXT[l.state]}</span>
                                  {chip && <span className={TONE[chip.tone]}>{chip.text}</span>}
                                  {l.row?.corrected_at && <span className="text-gray-500">corrected</span>}
                                </li>
                              )
                            })}
                          </ul>
                        )}
                      </div>
                      {canManage && (
                        <button type="button" data-testid="staff-board-open" onClick={() => setSheet(b.person)}
                          className="self-center text-xs border border-gray-700 hover:border-gray-500 text-gray-300 px-3 py-1.5 rounded-lg shrink-0">Mark</button>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </section>
        )}

        {(tab === 'month' || tab === 'schools') && (
          <div className="flex items-center justify-between gap-2">
            <button type="button" aria-label="Month before" onClick={() => setMonth(shiftMonth(month, -1))} className="px-3 py-1.5 border border-gray-700 rounded-lg text-sm">‹</button>
            <span className="text-sm text-gray-300">{formatDate(month, country, 'monthYear')}{month === monthBounds(now.date).from ? ' (so far)' : ''}</span>
            <button type="button" aria-label="Next month" disabled={month >= monthBounds(now.date).from} onClick={() => setMonth(shiftMonth(month, 1))} className="px-3 py-1.5 border border-gray-700 rounded-lg text-sm disabled:opacity-30">›</button>
          </div>
        )}

        {tab === 'month' && (
          <section className="space-y-2">
            {rowsBusy ? <p className="text-xs text-gray-500">Loading…</p> : (
              <div className="overflow-x-auto bg-gray-900 border border-gray-800 rounded-2xl">
                <table className="w-full text-sm" data-testid="staff-month-table">
                  <thead className="text-[11px] text-gray-500 uppercase">
                    <tr><th className="text-left px-3 py-2">Staff</th><th className="px-2">Days</th><th className="px-2">Present</th><th className="px-2">Late</th><th className="px-2">Half</th><th className="px-2">Leave</th><th className="px-2">Absent</th><th className="px-2" title="Days checked in away from the place">Away</th></tr>
                  </thead>
                  <tbody>
                    {monthLines.map(l => (
                      <tr key={l.person.id} className="border-t border-gray-800 cursor-pointer hover:bg-gray-800/50" onClick={() => router.push(`/company/staff/${l.person.id}?month=${month}`)}>
                        <td className="px-3 py-2"><span className="text-white">{l.person.full_name}</span><span className="block text-[11px] text-gray-500">{roleWord(l.person)}</span></td>
                        <td className="text-center text-gray-400">{l.s.scheduledDays || '—'}</td>
                        <td className="text-center text-green-400">{l.s.present}</td>
                        <td className="text-center text-amber-300">{l.s.late}</td>
                        <td className="text-center text-amber-200">{l.s.halfDays}</td>
                        <td className="text-center text-sky-300">{l.s.leavePaid + l.s.leaveUnpaid}</td>
                        <td className="text-center text-red-400">{l.s.absent}</td>
                        <td data-testid="month-away" className={`text-center ${l.s.away ? 'text-amber-300' : 'text-gray-600'}`}>{l.s.away ? `⚠️ ${l.s.away}` : 0}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            <p className="text-[11px] text-gray-500">Days = days with a shift. A day with two shifts counts once; Absent = a shift day that ended with no check-in. Away = days checked in outside the place&apos;s radius. Late is counted, never deducted.</p>
            <button type="button" data-testid="staff-month-csv" onClick={exportMonth} className="text-sm text-orange-400 hover:text-orange-300">Export CSV</button>
          </section>
        )}

        {tab === 'schools' && (
          <section className="space-y-3">
            {schoolRep.length === 0 ? (
              <p className="text-sm text-gray-500 bg-gray-900 border border-gray-800 rounded-2xl px-4 py-3">No schools yet. Add one in Places.</p>
            ) : schoolRep.map(s => (
              <div key={s.place.id} data-testid="school-report" className="bg-gray-900 border border-gray-800 rounded-2xl px-4 py-3 space-y-2">
                <div className="flex items-baseline justify-between gap-2">
                  <p className="text-sm font-semibold text-white">{s.place.name}{!s.place.is_active ? ' (off)' : ''}</p>
                  <p className="text-xs text-gray-400">{s.visits.length} visit{s.visits.length === 1 ? '' : 's'}{s.expected.length ? ` · ${s.expected.length} expected` : ''}{s.missed.length ? <span className="text-red-400"> · {s.missed.length} missed</span> : null}</p>
                </div>
                {s.place.lat == null && <p className="text-[11px] text-amber-300">No location set: check-ins here can&apos;t be verified.</p>}
                <ul className="space-y-0.5">
                  {[...s.visits.map(v => ({ date: v.date, who: v.profileId, v })), ...s.missed.map(m => ({ date: m.date, who: m.profileId, v: null }))]
                    .sort((a, b) => a.date.localeCompare(b.date))
                    .map((x, i) => {
                      const chip = x.v ? locationChip(x.v.row, s.place) : null
                      return (
                        <li key={i} className="text-xs flex flex-wrap gap-x-2">
                          <span className="text-gray-400 w-24">{formatDate(x.date, country, 'weekday')}</span>
                          <span className="text-gray-200">{nameOf(x.who)}</span>
                          {x.v ? (
                            <>
                              <span className="text-gray-400">{clockText(x.v.row.check_in_at, country)}</span>
                              {chip && <span className={TONE[chip.tone]}>{chip.text}</span>}
                            </>
                          ) : <span className="text-red-400">Missed</span>}
                        </li>
                      )
                    })}
                </ul>
              </div>
            ))}
            <p className="text-[11px] text-gray-500">Expected = days a shift is set at the school. Missed = that day ended with no check-in there (leave days aren&apos;t missed).</p>
            <button type="button" data-testid="school-csv" onClick={exportSchools} className="text-sm text-orange-400 hover:text-orange-300">Export CSV</button>
          </section>
        )}

        {tab === 'places' && companyId && (
          <PlacesTab places={data.places} canManage={canManage} companyId={companyId} dojo={dojo}
            onChange={places => setData(d => (d ? { ...d, places } : d))} />
        )}
      </div>

      {sheet && (
        <StaffDaySheet name={sheet.full_name} profileId={sheet.id} date={date} country={country} places={data.places}
          shiftsToday={shiftsOn(data.shifts, sheet.id, date)} rows={dayRows.filter(r => r.profile_id === sheet.id)}
          onSaved={onSaved} onClose={() => setSheet(null)} />
      )}
    </div>
  )
}

// ---- Places ----

function PlacesTab({ places, canManage, companyId, dojo, onChange }: {
  places: WorkPlace[]; canManage: boolean; companyId: string; dojo: boolean; onChange: (p: WorkPlace[]) => void
}) {
  const [adding, setAdding] = useState<PlaceKind | null>(null)
  const [newName, setNewName] = useState('')
  const [newAddress, setNewAddress] = useState('')
  const [editing, setEditing] = useState<string | null>(null)
  const [locText, setLocText] = useState('')
  const [radius, setRadius] = useState(String(DEFAULT_RADIUS_M))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const kindText: Record<PlaceKind, string> = { branch: 'Branch', school: 'School', other: 'Other place' }
  const sorted = [...places].sort((a, b) => Number(b.is_active) - Number(a.is_active) || a.kind.localeCompare(b.kind) || a.name.localeCompare(b.name))

  async function add() {
    const name = newName.trim().replace(/\s+/g, ' ')
    if (!name) { setError('Give it a name'); return }
    setBusy(true); setError('')
    const { data: { session } } = await supabase.auth.getSession()
    const { data, error: e } = await supabase.from('work_places').insert({
      company_id: companyId, name: name.slice(0, 80), kind: adding, address: newAddress.trim() || null, created_by: session?.user.id ?? null,
    }).select('*')
    setBusy(false)
    if (e || !data?.length) { setError("Couldn't add it. Try again."); return }
    onChange([...places, data[0] as WorkPlace])
    setAdding(null); setNewName(''); setNewAddress('')
    setEditing((data[0] as WorkPlace).id); setLocText(''); setRadius(String(DEFAULT_RADIUS_M))
  }

  async function update(id: string, patch: Partial<WorkPlace>) {
    setBusy(true); setError('')
    const { data, error: e } = await supabase.from('work_places').update(patch).eq('id', id).select('*')
    setBusy(false)
    if (e || !data?.length) { setError("Couldn't save. Try again."); return false }
    onChange(places.map(p => (p.id === id ? (data[0] as WorkPlace) : p)))
    return true
  }

  function pickMyLocation(id: string) {
    if (!navigator.geolocation) { setError("This phone can't share its location"); return }
    setBusy(true); setError('')
    navigator.geolocation.getCurrentPosition(
      async pos => {
        setBusy(false)
        const r = Math.max(20, Math.min(5000, Number(radius) || DEFAULT_RADIUS_M))
        if (await update(id, { lat: pos.coords.latitude, lng: pos.coords.longitude, radius_m: r })) setEditing(null)
      },
      () => { setBusy(false); setError('Location not allowed. Allow it in the browser, or paste a Google Maps link.') },
      { enableHighAccuracy: true, timeout: 15_000 },
    )
  }
  async function saveTyped(id: string) {
    const r = Math.max(20, Math.min(5000, Number(radius) || DEFAULT_RADIUS_M))
    if (!locText.trim()) { if (await update(id, { radius_m: r })) setEditing(null); return }
    const loc = parseLocation(locText)
    if (!loc) { setError('Paste a Google Maps link or "lat, lng" (e.g. 17.44, 78.35)'); return }
    if (await update(id, { lat: loc.lat, lng: loc.lng, radius_m: r })) setEditing(null)
  }

  return (
    <section className="space-y-3" data-testid="staff-places">
      <p className="text-xs text-gray-500">Staff check in at these places. With a location set, a check-in within the radius shows ✅ Verified; further away shows how far. A branch&apos;s place takes the branch&apos;s name and goes off while the branch is archived.{dojo ? ' Schools are tracked as one place each.' : ''}</p>
      <ul className="space-y-2">
        {sorted.map(p => (
          <li key={p.id} data-testid="place-row" className={`bg-gray-900 border border-gray-800 rounded-2xl px-4 py-3 space-y-2 ${p.is_active ? '' : 'opacity-60'}`}>
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <p className="text-sm text-white">{p.name}</p>
                <p className="text-[11px] text-gray-500">{kindText[p.kind]}{p.address ? ` · ${p.address}` : ''}{!p.is_active ? (p.branch_archived ? ' · branch archived' : ' · off') : ''}</p>
                <p className={`text-[11px] ${p.lat == null ? 'text-amber-300' : 'text-gray-400'}`}>
                  {p.lat == null ? 'No location set' : `Location set · within ${distanceText(p.radius_m)}`}
                </p>
              </div>
              {canManage && (
                <div className="flex gap-2 shrink-0">
                  <button type="button" onClick={() => { setEditing(editing === p.id ? null : p.id); setLocText(''); setRadius(String(p.radius_m)); setError('') }}
                    className="text-xs border border-gray-700 hover:border-gray-500 text-gray-300 px-2.5 py-1 rounded-lg">{p.lat == null ? 'Set location' : 'Location'}</button>
                  {p.kind !== 'branch' && (
                    <button type="button" disabled={busy} onClick={() => update(p.id, { is_active: !p.is_active })}
                      className="text-xs text-gray-400 hover:text-white px-1">{p.is_active ? 'Turn off' : 'Turn on'}</button>
                  )}
                </div>
              )}
            </div>
            {editing === p.id && (
              <div className="space-y-2 border-t border-gray-800 pt-2">
                <button type="button" data-testid="place-use-location" disabled={busy} onClick={() => pickMyLocation(p.id)}
                  className="w-full bg-orange-500 hover:bg-orange-600 text-white text-sm font-semibold py-2 rounded-lg disabled:opacity-50">
                  {busy ? 'Getting the location…' : 'Use my current location (stand at the place)'}
                </button>
                <input type="text" placeholder="…or paste a Google Maps link / lat, lng" value={locText} onChange={e => setLocText(e.target.value)}
                  className="w-full bg-gray-800 text-white rounded-lg px-3 py-2 text-sm border border-gray-700" />
                <div className="flex items-center gap-2">
                  <label className="text-xs text-gray-400 flex items-center gap-2">Radius
                    <input type="number" min={20} max={5000} value={radius} onChange={e => setRadius(e.target.value)}
                      className="w-20 bg-gray-800 text-white rounded-lg px-2 py-1.5 text-sm border border-gray-700" /> m
                  </label>
                  <button type="button" disabled={busy} onClick={() => saveTyped(p.id)} className="ml-auto text-sm text-orange-400 hover:text-orange-300">Save</button>
                </div>
              </div>
            )}
          </li>
        ))}
      </ul>
      {canManage && !adding && (
        <div className="flex gap-3">
          <button type="button" data-testid="add-school" onClick={() => { setAdding('school'); setError('') }} className="text-sm text-orange-400 hover:text-orange-300">+ Add school</button>
          <button type="button" onClick={() => { setAdding('other'); setError('') }} className="text-sm text-gray-400 hover:text-white">+ Other place</button>
        </div>
      )}
      {adding && (
        <div className="bg-gray-900 border border-gray-800 rounded-2xl px-4 py-3 space-y-2">
          <p className="text-sm text-white">{adding === 'school' ? 'New school' : 'New place'}</p>
          <input type="text" placeholder="Name" maxLength={80} value={newName} onChange={e => setNewName(e.target.value)} data-testid="new-place-name"
            className="w-full bg-gray-800 text-white rounded-lg px-3 py-2 text-sm border border-gray-700" />
          <input type="text" placeholder="Address (optional)" maxLength={200} value={newAddress} onChange={e => setNewAddress(e.target.value)}
            className="w-full bg-gray-800 text-white rounded-lg px-3 py-2 text-sm border border-gray-700" />
          <div className="flex gap-2">
            <button type="button" disabled={busy} onClick={add} data-testid="new-place-save" className="flex-1 bg-orange-500 hover:bg-orange-600 text-white font-semibold py-2 rounded-lg text-sm disabled:opacity-50">Add</button>
            <button type="button" onClick={() => setAdding(null)} className="px-3 text-sm text-gray-400">Cancel</button>
          </div>
        </div>
      )}
      {error && <p className="text-xs text-red-400">{error}</p>}
      <p className="text-[11px] text-gray-500">Branches come from Branches &amp; batches. Places are turned off, never deleted.</p>
    </section>
  )
}
