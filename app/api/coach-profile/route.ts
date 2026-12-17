// Coach profile (17 Dec). Rules: lib/coach-profile.ts; reads: lib/coach-profile-server.ts;
// SQL: supabase/migrations/20261217120000_coach_profiles.sql.
//
// GET  ?coach=<id>  (no id = me)
//   → { profile: PublicCoachProfile | null, mine?: { id, row, stats, name, photo_url, photosOn, slug, gym } }
//   Who: the coach themselves (with `mine`, for the edit screen); owner / partners (coaches switch) and coaches
//   of the same gym (the report block for a client of another coach); super admin any. Only public fields.
// POST { tagline, categories, … }  → { ok: true, handle }
//   Only a coach, only their own profile (the coach owns it: owners and partners can't edit it). The handle is
//   made here from the name the first time and never changes.
import { createClient } from '@supabase/supabase-js'
import { NextResponse } from 'next/server'
import { getCaller, forbidden, callerCan } from '@/lib/auth-server'
import { publicProfileByCoach, coachStats } from '@/lib/coach-profile-server'
import { waDigits } from '@/lib/phone'
import { cleanProfile, handleFromName, uniqueHandle, EMPTY_PROFILE, type CoachProfileRow } from '@/lib/coach-profile'

const admin = () => createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SECRET_KEY!,
  { auth: { autoRefreshToken: false, persistSession: false } }
)

const NOT_SET_UP = 'Coach profiles are not set up yet'

export async function GET(request: Request) {
  const { caller, error } = await getCaller(['super_admin', 'company_admin', 'partner', 'coach'])
  if (error) return error
  const coachId = new URL(request.url).searchParams.get('coach') || caller.userId
  const db = admin()

  const { data: coach } = await db.from('profiles').select('*').eq('id', coachId).maybeSingle()
  if (!coach || coach.role !== 'coach' || !coach.company_id) return NextResponse.json({ error: 'Not a coach' }, { status: 404 })
  const own = coachId === caller.userId
  const sameGym = coach.company_id === caller.companyId
  const allowed = caller.role === 'super_admin'
    || own
    || (caller.role === 'coach' && sameGym)
    || ((caller.role === 'company_admin' || caller.role === 'partner') && sameGym && callerCan(caller, 'coaches'))
  if (!allowed) return forbidden()

  const { data: row, error: rowErr } = await db.from('coach_profiles').select('*').eq('user_id', coachId).maybeSingle()
  if (rowErr) return NextResponse.json({ error: NOT_SET_UP, missing: true }, { status: 400 })
  const profile = row ? await publicProfileByCoach(db, coachId) : null
  if (!own) return NextResponse.json({ profile })

  const { data: company } = await db.from('companies').select('*').eq('id', coach.company_id).maybeSingle()
  const stats = await coachStats(db, coachId)
  return NextResponse.json({
    profile,
    mine: {
      id: coachId,
      row: (row as CoachProfileRow | null) ?? { ...EMPTY_PROFILE, handle: null },
      stats,
      name: coach.full_name || '',
      photo_url: coach.photo_url ?? null,
      photosOn: !!company?.staff_photos_enabled && 'photo_url' in coach,
      slug: company?.slug ?? null,
      // For Preview before saving (the edit screen draws the page from what's typed)
      gym: {
        name: company?.name || '',
        logo_url: company?.logo_url || null,
        logo_needs_dark_bg: !!company?.logo_needs_dark_bg,
        whatsapp: waDigits(company?.phone, company?.country),
      },
    },
  })
}

export async function POST(request: Request) {
  const { caller, error } = await getCaller(['coach'])
  if (error) return error
  if (!caller.companyId) return forbidden()
  let body: Record<string, unknown>
  try { body = await request.json() } catch { return NextResponse.json({ error: 'Send the profile as JSON' }, { status: 400 }) }

  const { value, problem } = cleanProfile(body)
  if (problem) return NextResponse.json({ error: problem }, { status: 400 })

  const db = admin()
  const { data: existing, error: readErr } = await db.from('coach_profiles').select('id, handle, company_id').eq('user_id', caller.userId).maybeSingle()
  if (readErr) return NextResponse.json({ error: NOT_SET_UP }, { status: 400 })

  if (existing) {
    const { error: upErr } = await db.from('coach_profiles').update(value).eq('id', existing.id)
    if (upErr) {
      console.error('Coach profile save error:', upErr)
      return NextResponse.json({ error: "Couldn't save your profile. Try again." }, { status: 400 })
    }
    return NextResponse.json({ ok: true, handle: existing.handle })
  }

  // First save: a handle from the name, free in this gym (two tries in case another coach saves at the same moment)
  const { data: me } = await db.from('profiles').select('full_name').eq('id', caller.userId).maybeSingle()
  const base = handleFromName(me?.full_name)
  for (let attempt = 0; attempt < 2; attempt++) {
    const { data: taken } = await db.from('coach_profiles').select('handle').eq('company_id', caller.companyId).like('handle', `${base}%`)
    const handle = uniqueHandle(base, (taken || []).map(t => t.handle as string))
    const { error: insErr } = await db.from('coach_profiles').insert({ ...value, user_id: caller.userId, company_id: caller.companyId, handle })
    if (!insErr) return NextResponse.json({ ok: true, handle })
    if (insErr.code !== '23505') {
      console.error('Coach profile insert error:', insErr)
      return NextResponse.json({ error: "Couldn't save your profile. Try again." }, { status: 400 })
    }
  }
  return NextResponse.json({ error: "Couldn't save your profile. Try again." }, { status: 409 })
}
