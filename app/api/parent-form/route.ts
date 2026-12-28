// The dojo's parent form link (ROADMAP #146): POST { action: 'new' | 'on' | 'off' } → { link }.
// Owner, or a manager with the members switch, of a dojo; only their own dojo's link. 'new' also makes the first one;
// the old link is marked replaced (never deleted) and stops working at once.
import { createClient } from '@supabase/supabase-js'
import { NextResponse } from 'next/server'
import { randomInt } from 'crypto'
import { getCaller, callerCan, forbidden, notPermitted } from '@/lib/auth-server'
import { isDojo } from '@/lib/labels'
import { CODE_CHARS, CODE_LENGTH } from '@/lib/join-form'

const COLUMNS = 'id, code, is_on, created_at'

export async function POST(request: Request) {
  const { caller, error: callerError } = await getCaller(['company_admin', 'partner'])
  if (callerError) return callerError
  if (!caller.companyId) return forbidden()
  if (!callerCan(caller, 'members')) return notPermitted('Adding students')
  const { action } = await request.json().catch(() => ({})) as { action?: string }
  if (action !== 'new' && action !== 'on' && action !== 'off') return NextResponse.json({ error: 'Invalid request' }, { status: 400 })

  const admin = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SECRET_KEY!,
    { auth: { autoRefreshToken: false, persistSession: false } }
  )
  const { data: company } = await admin.from('companies').select('business_type').eq('id', caller.companyId).single()
  if (!isDojo(company?.business_type)) return NextResponse.json({ error: 'The parent form is for dojos' }, { status: 400 })

  const failed = (message?: string) => {
    console.error('Parent form link error:', message)
    return NextResponse.json({ error: "Couldn't save. Please try again" }, { status: 400 })
  }
  if (action !== 'new') {
    const { data, error } = await admin.from('join_links').update({ is_on: action === 'on' })
      .eq('company_id', caller.companyId).is('replaced_at', null).select(COLUMNS)
    return error || !data?.length ? failed(error?.message) : NextResponse.json({ link: data[0] })
  }
  const old = await admin.from('join_links').update({ replaced_at: new Date().toISOString() })
    .eq('company_id', caller.companyId).is('replaced_at', null)
  if (old.error) return failed(old.error.message)
  const code = Array.from({ length: CODE_LENGTH }, () => CODE_CHARS[randomInt(CODE_CHARS.length)]).join('')
  const { data, error } = await admin.from('join_links')
    .insert({ company_id: caller.companyId, code, created_by: caller.userId }).select(COLUMNS)
  return error || !data?.length ? failed(error?.message) : NextResponse.json({ link: data[0] })
}
