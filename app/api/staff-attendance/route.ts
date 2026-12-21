// Staff attendance writes (20 Dec, ROADMAP #137). Rules: lib/staff-attendance.ts;
// SQL: supabase/migrations/20261220100000_staff_attendance.sql (the browser may only READ staff_attendance).
//
// POST { action, … }
//   check_in   { place_id?, shift_id?, reading?: { lat, lng, accuracy } }  — a coach / sensei or partner, for themselves.
//              The server picks today's date in the company's time zone, works out the location status and distance
//              from the place's saved location, and Late from the shift's start + the company's grace minutes.
//   check_out  { id }                                                       — own row, today, once.
//   mark       { profile_id, date, status, shift_id?, place_id?, time? }    — owner / partner (coaches switch):
//              Present (Late worked out from the time), Half day, Leave paid / unpaid. Only where nothing is saved yet.
//   correct    { id, status?, time?, place_id?, note }                      — owner / partner (coaches switch); note required.
//              The first correction keeps the original status / time / place (original_*).
// Nothing is ever deleted.
import { createClient } from '@supabase/supabase-js'
import { NextResponse } from 'next/server'
import { getCaller, forbidden, callerCan, notPermitted } from '@/lib/auth-server'
import { normalizeCountry } from '@/lib/locale'
import {
  locationStatus, localNow, localToIso, isLate, shiftActiveOn, timeToMinutes, validReading, graceMinutes,
  NOTE_MAX, withBranches, type StaffShift, type WorkPlace, type AttendanceStatus, type BranchLite,
} from '@/lib/staff-attendance'

const admin = () => createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SECRET_KEY!,
  { auth: { autoRefreshToken: false, persistSession: false } }
)

const bad = (error: string, status = 400) => NextResponse.json({ error }, { status })
const NOT_SET_UP = 'Staff attendance is not set up yet'
const MARK_STATUSES: AttendanceStatus[] = ['present', 'late', 'half_day', 'leave_paid', 'leave_unpaid']
const isDate = (v: unknown): v is string => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v)

type Db = ReturnType<typeof admin>

async function loadCompany(db: Db, companyId: string) {
  const { data } = await db.from('companies').select('*').eq('id', companyId).maybeSingle()
  return data as { staff_attendance_enabled?: boolean | null; staff_late_grace_min?: number | null; country?: string | null } | null
}
async function loadPlace(db: Db, companyId: string, id: unknown): Promise<WorkPlace | null | 'bad'> {
  if (id == null || id === '') return null
  if (typeof id !== 'string') return 'bad'
  const { data } = await db.from('work_places').select('*').eq('id', id).maybeSingle()
  if (!data || data.company_id !== companyId) return 'bad'
  return (await followBranches(db, [data as WorkPlace]))[0]
}
// A branch's place follows its branch (withBranches): its name, and off while the branch is archived
async function followBranches(db: Db, places: WorkPlace[]): Promise<WorkPlace[]> {
  const ids = places.filter(p => p.kind === 'branch' && p.branch_id).map(p => p.branch_id as string)
  if (!ids.length) return places
  const { data, error } = await db.from('branches').select('id, name, is_archived').in('id', ids)
  return error ? places : withBranches(places, (data || []) as BranchLite[])
}
async function loadShift(db: Db, profileId: string, id: unknown): Promise<StaffShift | null | 'bad'> {
  if (id == null || id === '') return null
  if (typeof id !== 'string') return 'bad'
  const { data } = await db.from('staff_shifts').select('*').eq('id', id).maybeSingle()
  if (!data || data.profile_id !== profileId) return 'bad'
  return data as StaffShift
}

export async function POST(request: Request) {
  const { caller, error } = await getCaller(['super_admin', 'company_admin', 'partner', 'coach'])
  if (error) return error
  let body: Record<string, unknown>
  try { body = await request.json() } catch { return bad('Send JSON') }
  const action = body.action
  const db = admin()

  // ---- Check in / out: the person themselves ----
  if (action === 'check_in' || action === 'check_out') {
    if (caller.role !== 'coach' && caller.role !== 'partner') return forbidden()
    if (!caller.companyId) return forbidden()
    const company = await loadCompany(db, caller.companyId)
    if (!company || !('staff_attendance_enabled' in company)) return bad(NOT_SET_UP)
    if (!company.staff_attendance_enabled) return bad('Staff attendance is turned off for this gym')
    const country = normalizeCountry(company.country)
    const now = localNow(country)

    if (action === 'check_out') {
      if (typeof body.id !== 'string') return bad('Which check-in?')
      const { data: row } = await db.from('staff_attendance').select('*').eq('id', body.id).maybeSingle()
      if (!row || row.profile_id !== caller.userId) return forbidden()
      if (row.work_date !== now.date) return bad('You can only check out today')
      if (row.check_out_at) return bad('Already checked out')
      if (!row.check_in_at) return bad('Not checked in')
      const { data: up, error: upErr } = await db.from('staff_attendance')
        .update({ check_out_at: new Date().toISOString() }).eq('id', row.id).is('check_out_at', null).select('*')
      if (upErr || !up?.length) { if (upErr) console.error('Staff check-out error:', upErr); return bad("Couldn't check out. Try again.") }
      return NextResponse.json({ ok: true, row: up[0] })
    }

    const shift = await loadShift(db, caller.userId, body.shift_id)
    if (shift === 'bad') return bad('That shift is not yours')
    if (shift && !shiftActiveOn(shift, now.date)) return bad('That shift is not on today')
    let place = await loadPlace(db, caller.companyId, body.place_id ?? shift?.place_id ?? null)
    if (place === 'bad') return bad('Pick a place of this gym')
    if (place && !place.is_active) return bad(place.branch_archived ? 'That branch is archived' : 'That place is turned off')
    if (!place) {
      // No place picked: fine only when the gym has no active places at all
      const { data: activeRows, error: plErr } = await db.from('work_places').select('*').eq('company_id', caller.companyId).eq('is_active', true)
      if (plErr) return bad(NOT_SET_UP)
      const active = (await followBranches(db, (activeRows || []) as WorkPlace[])).filter(p => p.is_active)
      if (active.length > 1) return bad('Pick where you are')
      if (active.length === 1) place = active[0]
    }

    const reading = validReading(body.reading) ? body.reading as { lat: number; lng: number; accuracy?: number | null } : null
    const loc = locationStatus(place, reading)
    const late = shift ? isLate(shift, now.minutes, graceMinutes(company)) : false
    const accuracy = reading && typeof reading.accuracy === 'number' && Number.isFinite(reading.accuracy) ? Math.min(Math.round(reading.accuracy), 100000) : null
    const insert = {
      company_id: caller.companyId,
      profile_id: caller.userId,
      work_date: now.date,
      shift_id: shift?.id ?? null,
      place_id: place?.id ?? null,
      status: late ? 'late' : 'present',
      check_in_at: new Date().toISOString(),
      in_lat: reading?.lat ?? null,
      in_lng: reading?.lng ?? null,
      in_accuracy_m: accuracy,
      in_distance_m: loc.distance,
      location_status: loc.status,
      source: 'self',
      marked_by: caller.userId,
    }
    const { data: ins, error: insErr } = await db.from('staff_attendance').insert(insert).select('*')
    if (insErr) {
      if (insErr.code === '23505') return bad(shift ? 'Already checked in for this shift' : 'Already checked in here today', 409)
      console.error('Staff check-in error:', insErr)
      return bad("Couldn't check in. Try again.")
    }
    return NextResponse.json({ ok: true, row: ins?.[0] })
  }

  // ---- Mark / correct: owner, partners with the coaches switch, super admin ----
  if (action !== 'mark' && action !== 'correct') return bad('Unknown action')
  if (!['super_admin', 'company_admin', 'partner'].includes(caller.role)) return forbidden()
  if (!callerCan(caller, 'coaches')) return notPermitted('Managing staff')

  if (action === 'mark') {
    if (typeof body.profile_id !== 'string') return bad('Who?')
    const { data: person } = await db.from('profiles').select('id, role, company_id').eq('id', body.profile_id).maybeSingle()
    if (!person || !['coach', 'partner'].includes(person.role) || !person.company_id) return bad('Not a staff login of this gym')
    if (caller.role !== 'super_admin' && person.company_id !== caller.companyId) return forbidden()
    const companyId = person.company_id as string
    const company = await loadCompany(db, companyId)
    if (!company || !('staff_attendance_enabled' in company)) return bad(NOT_SET_UP)
    const country = normalizeCountry(company.country)
    const now = localNow(country)
    if (!isDate(body.date) || body.date > now.date) return bad('Pick today or an earlier day')
    const date = body.date
    const status = body.status as AttendanceStatus
    if (!MARK_STATUSES.includes(status)) return bad('Pick Present, Half day or Leave')
    const shift = await loadShift(db, person.id, body.shift_id)
    if (shift === 'bad') return bad('That shift is not theirs')
    if (shift && !shiftActiveOn(shift, date)) return bad('That shift is not on that day')
    const place = await loadPlace(db, companyId, body.place_id ?? shift?.place_id ?? null)
    if (place === 'bad') return bad('Pick a place of this gym')
    const leave = status === 'leave_paid' || status === 'leave_unpaid'
    let checkIn: string | null = null
    let finalStatus: AttendanceStatus = status
    if (!leave) {
      const mins = timeToMinutes(typeof body.time === 'string' ? body.time : '')
      if (mins == null) return bad('Set the time they came')
      if (date === now.date && mins > now.minutes) return bad('That time has not come yet')
      checkIn = localToIso(country, date, mins)
      if (status === 'present' && shift && isLate(shift, mins, graceMinutes(company))) finalStatus = 'late'
    }
    const { data: ins, error: insErr } = await db.from('staff_attendance').insert({
      company_id: companyId,
      profile_id: person.id,
      work_date: date,
      shift_id: shift?.id ?? null,
      place_id: leave && !shift ? null : place?.id ?? null,
      status: finalStatus,
      check_in_at: checkIn,
      location_status: 'owner_marked',
      source: 'owner',
      marked_by: caller.userId,
    }).select('*')
    if (insErr) {
      if (insErr.code === '23505') return bad('Already marked. Use Correct to change it.', 409)
      console.error('Staff mark error:', insErr)
      return bad("Couldn't save. Try again.")
    }
    return NextResponse.json({ ok: true, row: ins?.[0] })
  }

  // correct
  if (typeof body.id !== 'string') return bad('Which day?')
  const note = typeof body.note === 'string' ? body.note.trim().replace(/\s+/g, ' ') : ''
  if (!note) return bad('Add a note: why it changed')
  if (note.length > NOTE_MAX) return bad(`Keep the note under ${NOTE_MAX} characters`)
  const { data: row } = await db.from('staff_attendance').select('*').eq('id', body.id).maybeSingle()
  if (!row) return bad('Not found', 404)
  if (caller.role !== 'super_admin' && row.company_id !== caller.companyId) return forbidden()
  const company = await loadCompany(db, row.company_id)
  const country = normalizeCountry(company?.country)

  const patch: Record<string, unknown> = {
    corrected_by: caller.userId, corrected_at: new Date().toISOString(), correction_note: note,
  }
  if (body.status !== undefined) {
    if (!MARK_STATUSES.includes(body.status as AttendanceStatus)) return bad('Pick a status')
    patch.status = body.status
  }
  if (body.time !== undefined && body.time !== null && body.time !== '') {
    const mins = timeToMinutes(String(body.time))
    if (mins == null) return bad('Set a valid time')
    patch.check_in_at = localToIso(country, row.work_date, mins)
  }
  if (body.place_id !== undefined) {
    const place = await loadPlace(db, row.company_id, body.place_id)
    if (place === 'bad') return bad('Pick a place of this gym')
    patch.place_id = place?.id ?? null
  }
  // The first correction keeps what was there
  if (!row.corrected_at) {
    patch.original_status = row.status
    patch.original_check_in_at = row.check_in_at
    patch.original_place_id = row.place_id
  }
  const { data: up, error: upErr } = await db.from('staff_attendance').update(patch).eq('id', row.id).select('*')
  if (upErr || !up?.length) {
    if (upErr?.code === '23505') return bad('They already have a check-in at that place that day', 409)
    if (upErr) console.error('Staff correct error:', upErr)
    return bad("Couldn't save. Try again.")
  }
  return NextResponse.json({ ok: true, row: up[0] })
}
