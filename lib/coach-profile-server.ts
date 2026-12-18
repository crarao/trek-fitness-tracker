// Server-only reads for the coach profile (17 Dec): the numbers, the public page and the report block.
// Always with the server key (the public page has no login; the report block is read for a client's coach,
// whose row other coaches can't read). Returns only public fields: never client names or client data.
// Rules: lib/coach-profile.ts.
import type { SupabaseClient } from '@supabase/supabase-js'
import { waDigits } from './phone'
import { companyOff } from './company-type'
import {
  type CoachProfileRow, type CoachStats, type PublicCoachProfile,
  monthsSince, profileAddress, shownStats,
} from './coach-profile'

type Company = {
  id: string
  name: string | null
  slug?: string | null
  phone?: string | null
  country?: string | null
  logo_url?: string | null
  logo_needs_dark_bg?: boolean | null
  staff_photos_enabled?: boolean | null
  is_active?: boolean | null
}
type CoachLogin = { id: string; full_name: string | null; role: string; company_id: string | null; archived_at: string | null; photo_url?: string | null }

const PAGE = 1000

// Today in India time ('YYYY-MM-DD'); no company timezone is stored (same as the reports)
export const istTodayIso = () => new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10)

// Sessions coached = sessions this coach logged; clients = distinct clients in them; months since the first one
export async function coachStats(admin: SupabaseClient, coachId: string, today = istTodayIso()): Promise<CoachStats> {
  const clients = new Set<string>()
  let sessions = 0
  let first: string | null = null
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await admin.from('logged_sessions')
      .select('client_id, session_date')
      .eq('logged_by', coachId)
      .order('session_date', { ascending: true })
      .range(from, from + PAGE - 1)
    if (error) { console.error('Coach stats error:', error); break }
    const rows = (data || []) as { client_id: string; session_date: string }[]
    for (const r of rows) {
      sessions++
      clients.add(r.client_id)
      if (!first) first = r.session_date
    }
    if (rows.length < PAGE) break
  }
  return { sessions, clients: clients.size, months: monthsSince(first, today) }
}

function build(row: CoachProfileRow, company: Company, coach: CoachLogin, stats: CoachStats): PublicCoachProfile {
  return {
    gym: {
      name: company.name || '',
      logo_url: company.logo_url || null,
      logo_needs_dark_bg: !!company.logo_needs_dark_bg,
      whatsapp: waDigits(company.phone, company.country),
    },
    // Photo only while the gym's Staff photos switch is on (same rule as the app's headers)
    coach: { name: (coach.full_name || '').trim(), photo_url: company.staff_photos_enabled ? coach.photo_url || null : null },
    handle: row.handle,
    tagline: row.tagline,
    categories: row.categories || [],
    years_coaching: row.years_coaching,
    languages: row.languages,
    bio: row.bio,
    certifications: row.certifications || [],
    instagram: row.instagram,
    stats: shownStats(stats, row),
    address: profileAddress(company.slug, row.handle),
  }
}

// A live coach login of an active gym (turned-off coaches and deactivated gyms have no page)
const live = (coach: CoachLogin | null, company: Company | null): boolean =>
  !!coach && !!company && coach.role === 'coach' && !coach.archived_at && coach.company_id === company.id && !companyOff(company)

// Public page: <slug>.getcoachboard.com/coaches/<handle>. null = no such page (404).
export async function publicProfileByHandle(admin: SupabaseClient, slug: string, handle: string): Promise<PublicCoachProfile | null> {
  const { data: company } = await admin.from('companies').select('*').eq('slug', slug.toLowerCase()).maybeSingle()
  if (!company) return null
  const { data: row, error } = await admin.from('coach_profiles').select('*').eq('company_id', company.id).eq('handle', handle.toLowerCase()).maybeSingle()
  if (error || !row) return null
  const { data: coach } = await admin.from('profiles').select('*').eq('id', (row as CoachProfileRow).user_id).maybeSingle()
  if (!live(coach as CoachLogin | null, company as Company)) return null
  const stats = await coachStats(admin, (coach as CoachLogin).id)
  return build(row as CoachProfileRow, company as Company, coach as CoachLogin, stats)
}

// One coach's profile by their login id (report block, owner view, the coach's own Preview).
// null = no profile yet (or not a live coach).
export async function publicProfileByCoach(admin: SupabaseClient, coachId: string): Promise<PublicCoachProfile | null> {
  const { data: coach } = await admin.from('profiles').select('*').eq('id', coachId).maybeSingle()
  if (!coach?.company_id) return null
  const [{ data: company }, { data: row, error }] = await Promise.all([
    admin.from('companies').select('*').eq('id', coach.company_id).maybeSingle(),
    admin.from('coach_profiles').select('*').eq('user_id', coachId).maybeSingle(),
  ])
  if (error || !row || !live(coach as CoachLogin, company as Company | null)) return null
  const stats = await coachStats(admin, coachId)
  return build(row as CoachProfileRow, company as Company, coach as CoachLogin, stats)
}
