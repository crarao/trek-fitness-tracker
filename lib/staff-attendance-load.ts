// Browser reads for staff attendance (owner / partner screens). Rules: lib/staff-attendance.ts.
// One call = the company, its staff logins (coaches / senseis and partners), places, shifts and the rows of a
// date range. null = Staff attendance is off for the company, or its tables aren't there yet (SQL not run).
import { supabase } from './supabase'
import { type Country, normalizeCountry } from './locale'
import {
  type WorkPlace, type StaffShift, type StaffAttendanceRow,
  PLACE_COLUMNS, SHIFT_COLUMNS, ATTENDANCE_COLUMNS, staffAttendanceOn, graceMinutes, withBranches, type BranchLite,
} from './staff-attendance'

export type StaffPerson = { id: string; full_name: string; role: 'coach' | 'partner'; archived_at: string | null; photo_url: string | null }
export type StaffData = {
  companyName: string
  country: Country
  grace: number
  businessType: string | null
  partnerWord: string | null
  staffPhotos: boolean
  staff: StaffPerson[]
  places: WorkPlace[]
  shifts: StaffShift[]
  rows: StaffAttendanceRow[]
}

export async function loadStaffData(companyId: string, from: string, to: string): Promise<StaffData | null> {
  const { data: company, error } = await supabase.from('companies').select('*').eq('id', companyId).maybeSingle()
  if (error || !company || !staffAttendanceOn(company as { staff_attendance_enabled?: boolean | null })) return null
  const [people, pl, sh, at, br] = await Promise.all([
    supabase.from('profiles').select('*').eq('company_id', companyId).in('role', ['coach', 'partner']),
    supabase.from('work_places').select(PLACE_COLUMNS).eq('company_id', companyId).order('created_at'),
    supabase.from('staff_shifts').select(SHIFT_COLUMNS).eq('company_id', companyId),
    loadRows(companyId, from, to),
    loadBranches(companyId),
  ])
  if (pl.error || sh.error || at === null) return null
  const c = company as { name?: string; country?: string | null; business_type?: string | null; partner_word?: string | null; staff_photos_enabled?: boolean | null }
  return {
    companyName: c.name || '',
    country: normalizeCountry(c.country),
    grace: graceMinutes(company as { staff_late_grace_min?: number | null }),
    businessType: c.business_type ?? null,
    partnerWord: c.partner_word ?? null,
    staffPhotos: !!c.staff_photos_enabled,
    staff: ((people.data || []) as Record<string, unknown>[]).map(p => ({
      id: p.id as string,
      full_name: (p.full_name as string) || '',
      role: p.role as 'coach' | 'partner',
      archived_at: (p.archived_at as string | null) ?? null,
      photo_url: (p.photo_url as string | null) ?? null,
    })).sort((a, b) => a.full_name.localeCompare(b.full_name)),
    places: withBranches((pl.data || []) as WorkPlace[], br),
    shifts: (sh.data || []) as StaffShift[],
    rows: at,
  }
}

// The gym's branches (for withBranches). null = no branches table / not readable: places stay as stored
export async function loadBranches(companyId: string): Promise<BranchLite[] | null> {
  const { data, error } = await supabase.from('branches').select('id, name, is_archived').eq('company_id', companyId)
  return error ? null : (data || []) as BranchLite[]
}

// Rows of a date range, paged (the 1,000-row cap). null = table not there / not allowed
export async function loadRows(companyId: string, from: string, to: string): Promise<StaffAttendanceRow[] | null> {
  const out: StaffAttendanceRow[] = []
  for (let page = 0; page < 50; page++) {
    const { data, error } = await supabase.from('staff_attendance').select(ATTENDANCE_COLUMNS)
      .eq('company_id', companyId).gte('work_date', from).lte('work_date', to)
      .order('work_date').order('id').range(page * 1000, page * 1000 + 999)
    if (error) return null
    out.push(...((data || []) as StaffAttendanceRow[]))
    if (!data || data.length < 1000) break
  }
  return out
}

// Who shows on the board for a day: active logins, plus turned-off ones who have a row that day
export function staffForDay(d: StaffData, rows: StaffAttendanceRow[]): StaffPerson[] {
  const withRows = new Set(rows.map(r => r.profile_id))
  return d.staff.filter(p => !p.archived_at || withRows.has(p.id))
}

// Server writes (/api/staff-attendance)
export async function postAttendance(body: Record<string, unknown>): Promise<{ ok: boolean; error?: string; row?: StaffAttendanceRow }> {
  const res = await fetch('/api/staff-attendance', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
  const json = await res.json().catch(() => ({})) as { error?: string; row?: StaffAttendanceRow }
  return { ok: res.ok && !!json.row, error: json.error, row: json.row }
}
