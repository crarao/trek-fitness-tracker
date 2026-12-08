// The owner's Managers section (8 Dec, #125; lib/staff-permissions.ts). Managers are role 'partner'.
// POST { managerId, permissions }  → what the manager may do (profiles.staff_permissions)
// POST { managerId, active }       → turn the login off (archived_at + Auth ban, like coaches) or back on
// Only the owner (company_admin) of the manager's gym, or super admin. Managers are never deleted here: their past
// work keeps showing who did it. Turning one back on counts against companies.partner_limit.
import { createClient } from '@supabase/supabase-js'
import { NextResponse } from 'next/server'
import { getCaller, forbidden } from '@/lib/auth-server'
import { normalizePermissions, partnerWord } from '@/lib/staff-permissions'

export async function POST(request: Request) {
  const { caller, error: callerError } = await getCaller(['super_admin', 'company_admin'])
  if (callerError) return callerError

  const body = await request.json().catch(() => ({}))
  const managerId = body?.managerId
  if (typeof managerId !== 'string' || !managerId) return NextResponse.json({ error: 'managerId required' }, { status: 400 })
  const hasPermissions = body.permissions && typeof body.permissions === 'object'
  const hasActive = typeof body.active === 'boolean'
  if (!hasPermissions && !hasActive) return NextResponse.json({ error: 'Nothing to change' }, { status: 400 })

  const supabaseAdmin = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SECRET_KEY!,
    { auth: { autoRefreshToken: false, persistSession: false } }
  )

  const { data: target } = await supabaseAdmin.from('profiles').select('role, company_id, archived_at').eq('id', managerId).maybeSingle()
  if (!target || target.role !== 'partner') return forbidden()
  if (caller.role !== 'super_admin' && target.company_id !== caller.companyId) return forbidden()

  if (hasPermissions) {
    const permissions = normalizePermissions(body.permissions)
    const { data, error } = await supabaseAdmin.from('profiles').update({ staff_permissions: permissions })
      .eq('id', managerId).select('id')
    if (error || !data?.length) {
      console.error('managers permissions error:', error?.message)
      return NextResponse.json({ error: "Couldn't save. Ask CoachBoard to finish the manager setup." }, { status: 400 })
    }
    return NextResponse.json({ success: true, permissions })
  }

  const active = body.active as boolean
  if (active && target.archived_at) {
    const [{ data: company }, { count }] = await Promise.all([
      supabaseAdmin.from('companies').select('*').eq('id', target.company_id).single(),
      supabaseAdmin.from('profiles').select('id', { count: 'exact', head: true })
        .eq('company_id', target.company_id).eq('role', 'partner').is('archived_at', null),
    ])
    const limit = company?.partner_limit ?? 2
    if ((count ?? 0) >= limit) {
      return NextResponse.json({ error: `${partnerWord(company)} limit reached (${limit}). Turn another one off, or contact CoachBoard.` }, { status: 400 })
    }
  }

  const { error: profileError } = await supabaseAdmin.from('profiles')
    .update({ archived_at: active ? null : new Date().toISOString() }).eq('id', managerId)
  if (profileError) return NextResponse.json({ error: 'Couldn\'t save. Try again.' }, { status: 400 })

  const { error: authError } = await supabaseAdmin.auth.admin.updateUserById(managerId, {
    ban_duration: active ? 'none' : '876000h',
  })
  if (authError) {
    return NextResponse.json({ error: 'Saved, but the login could not be ' + (active ? 'unblocked' : 'blocked') + ': ' + authError.message }, { status: 400 })
  }
  return NextResponse.json({ success: true })
}
