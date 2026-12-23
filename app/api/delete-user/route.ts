import { createClient } from '@supabase/supabase-js'
import { NextResponse } from 'next/server'
import { getCaller, STAFF, checkCanManageClient, callerCan, notPermitted } from '@/lib/auth-server'
import { deletePerson } from '@/lib/delete-records'

export async function POST(request: Request) {
  const supabaseAdmin = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SECRET_KEY!,
    { auth: { autoRefreshToken: false, persistSession: false } }
  )

  const { user_id } = await request.json()
  if (!user_id || typeof user_id !== 'string') return NextResponse.json({ error: 'user_id required' }, { status: 400 })

  // Only staff of the client's own gym (or super admin)
  const { caller, error: callerError } = await getCaller(STAFF)
  if (callerError) return callerError
  if (!callerCan(caller, 'members')) return notPermitted('Editing members')
  const notAllowed = await checkCanManageClient(caller, user_id)
  if (notAllowed) return notAllowed

  // Clients only, refused with a numbered receipt, stops at the first error (lib/delete-records.ts)
  const { status, body } = await deletePerson(supabaseAdmin, user_id)
  return NextResponse.json(body, { status })
}
