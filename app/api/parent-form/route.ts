// The dojo's parent form (ROADMAP #146): POST { action: 'new' | 'on' | 'off' } → { link }, and
// { action: 'decline' | 'restore', id } → { ok } for one form (approving is /api/create-user, lib/join-claim.ts).
// Owner, or a manager with the members switch, of a dojo; only their own dojo's link (company_id is ignored). Super
// admin: any dojo's link, by company_id, but not its forms (the dojo decides on those). 'new' also makes the first one;
// the old link is marked replaced (never deleted) and stops working at once.
import { createClient } from '@supabase/supabase-js'
import { NextResponse } from 'next/server'
import { randomInt } from 'crypto'
import { getCaller, callerCan, forbidden, notPermitted } from '@/lib/auth-server'
import { isDojo } from '@/lib/labels'
import { CODE_CHARS, CODE_LENGTH } from '@/lib/join-form'
import { FORM_HANDLED, stillOpen } from '@/lib/join-claim'

const UUID = /^[0-9a-f-]{36}$/i
const COLUMNS = 'id, code, is_on, created_at'

export async function POST(request: Request) {
  const { caller, error: callerError } = await getCaller(['company_admin', 'partner', 'super_admin'])
  if (callerError) return callerError
  if (!callerCan(caller, 'members')) return notPermitted('Adding students')
  const { action, id, company_id } = await request.json().catch(() => ({})) as { action?: string; id?: string; company_id?: unknown }
  const superAdmin = caller.role === 'super_admin'
  const companyId = superAdmin ? (typeof company_id === 'string' && UUID.test(company_id) ? company_id : null) : caller.companyId
  if (!companyId) return superAdmin ? NextResponse.json({ error: 'Invalid request' }, { status: 400 }) : forbidden()
  const decides = action === 'decline' || action === 'restore'
  if (decides && superAdmin) return forbidden()
  if (!decides && action !== 'new' && action !== 'on' && action !== 'off') return NextResponse.json({ error: 'Invalid request' }, { status: 400 })

  const admin = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SECRET_KEY!,
    { auth: { autoRefreshToken: false, persistSession: false } }
  )
  const { data: company } = await admin.from('companies').select('business_type').eq('id', companyId).single()
  if (!isDojo(company?.business_type)) return NextResponse.json({ error: 'The parent form is for dojos' }, { status: 400 })

  const failed = (message?: string) => {
    console.error('Parent form link error:', message)
    return NextResponse.json({ error: "Couldn't save. Please try again" }, { status: 400 })
  }
  if (decides) {
    if (typeof id !== 'string' || !UUID.test(id)) return NextResponse.json({ error: 'Invalid request' }, { status: 400 })
    // Declined = hidden, never deleted; Put back makes it wait again
    const mine = admin.from('join_requests').update(action === 'decline'
      ? { status: 'declined', decided_by: caller.userId, decided_at: new Date().toISOString() }
      : { status: 'waiting', decided_by: null, decided_at: null }).eq('id', id).eq('company_id', companyId)
    const { data, error } = await (action === 'decline' ? mine.or(stillOpen()) : mine.eq('status', 'declined')).select('id')
    if (error) return failed(error.message)
    return data?.length ? NextResponse.json({ ok: true }) : NextResponse.json({ error: FORM_HANDLED }, { status: 409 })
  }
  if (action !== 'new') {
    const { data, error } = await admin.from('join_links').update({ is_on: action === 'on' })
      .eq('company_id', companyId).is('replaced_at', null).select(COLUMNS)
    return error || !data?.length ? failed(error?.message) : NextResponse.json({ link: data[0] })
  }
  const old = await admin.from('join_links').update({ replaced_at: new Date().toISOString() })
    .eq('company_id', companyId).is('replaced_at', null)
  if (old.error) return failed(old.error.message)
  const code = Array.from({ length: CODE_LENGTH }, () => CODE_CHARS[randomInt(CODE_CHARS.length)]).join('')
  const { data, error } = await admin.from('join_links')
    .insert({ company_id: companyId, code, created_by: caller.userId }).select(COLUMNS)
  return error || !data?.length ? failed(error?.message) : NextResponse.json({ link: data[0] })
}
