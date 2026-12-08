// Owner / partner / sensei (coach) photo (7 Dec). POST multipart { profileId, file } or { profileId, remove: '1' }
// → { url } / { success: true }. Who may set whose photo:
//   everyone on this list: their own; owner / partner: their gym's coaches (senseis); super admin: any staff login.
// Never a client (no member photos). The phone has already shrunk the photo (lib/staff-photo.ts); this route only
// accepts a small JPEG / PNG / WebP. Saved with the server key in the public `branding` bucket, so no Storage rule
// is needed for staff; every upload gets a new name (nothing overwritten). Remove clears photo_url, the file stays.
// Only when the gym's Staff photos switch is on (companies.staff_photos_enabled, super admin sets it).
// SQL: db/2026-12-07-staff-photos.md (profiles.photo_url, companies.staff_photos_enabled).
import { createClient } from '@supabase/supabase-js'
import { NextResponse } from 'next/server'
import { getCaller, forbidden, callerCan } from '@/lib/auth-server'
import { MAX_UPLOAD_BYTES } from '@/lib/staff-photo'

const STAFF_ROLES = ['company_admin', 'partner', 'coach']
const TYPES: Record<string, string> = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' }

export async function POST(request: Request) {
  const { caller, error: callerError } = await getCaller(['super_admin', 'company_admin', 'partner', 'coach'])
  if (callerError) return callerError

  let form: FormData
  try {
    form = await request.formData()
  } catch {
    return NextResponse.json({ error: 'Send the photo as a form' }, { status: 400 })
  }
  const profileId = form.get('profileId')
  const remove = form.get('remove') === '1'
  const file = form.get('file')
  if (typeof profileId !== 'string' || !profileId) return NextResponse.json({ error: 'Missing profileId' }, { status: 400 })

  const supabaseAdmin = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SECRET_KEY!,
    { auth: { autoRefreshToken: false, persistSession: false } }
  )

  const { data: target } = await supabaseAdmin.from('profiles').select('role, company_id').eq('id', profileId).maybeSingle()
  if (!target || !STAFF_ROLES.includes(target.role) || !target.company_id) return forbidden()
  const own = profileId === caller.userId
  const allowed = own
    || caller.role === 'super_admin'
    || ((caller.role === 'company_admin' || caller.role === 'partner') && target.role === 'coach' && target.company_id === caller.companyId
        && callerCan(caller, 'coaches'))
  if (!allowed) return forbidden()

  // The gym's Staff photos switch (super admin, Companies → Edit → Staff tools). Off = no new photos; Remove still works
  if (!remove && caller.role !== 'super_admin') {
    const { data: company } = await supabaseAdmin.from('companies').select('staff_photos_enabled').eq('id', target.company_id).maybeSingle()
    if (!company?.staff_photos_enabled) return NextResponse.json({ error: 'Photos are not turned on for this gym' }, { status: 403 })
  }

  let url: string | null = null
  if (!remove) {
    if (!(file instanceof Blob)) return NextResponse.json({ error: 'Pick a photo' }, { status: 400 })
    const ext = TYPES[file.type]
    if (!ext) return NextResponse.json({ error: 'Pick a photo (JPG, PNG or WebP)' }, { status: 400 })
    if (file.size > MAX_UPLOAD_BYTES) return NextResponse.json({ error: 'That photo is too big. Update the app and try again.' }, { status: 400 })
    const path = `${target.company_id}/staff-${profileId}-${Date.now()}.${ext}`
    const { error: upErr } = await supabaseAdmin.storage.from('branding')
      .upload(path, file, { contentType: file.type, upsert: false })
    if (upErr) {
      console.error('Staff photo upload error:', upErr)
      return NextResponse.json({ error: "Couldn't upload the photo. Try again." }, { status: 400 })
    }
    url = supabaseAdmin.storage.from('branding').getPublicUrl(path).data.publicUrl
  }

  const { error: saveErr } = await supabaseAdmin.from('profiles').update({ photo_url: url }).eq('id', profileId)
  if (saveErr) {
    console.error('Staff photo save error:', saveErr)
    const missing = /photo_url/.test(saveErr.message)
    return NextResponse.json({ error: missing ? 'Photos are not set up yet' : "Couldn't save the photo" }, { status: 400 })
  }
  return NextResponse.json(remove ? { success: true } : { url })
}
