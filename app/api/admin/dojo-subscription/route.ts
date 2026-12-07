import { createClient } from '@supabase/supabase-js'
import { NextResponse } from 'next/server'
import { getCaller } from '@/lib/auth-server'
import { SUBSCRIPTION_COLUMNS } from '@/lib/billing-plans'

// Super Admin → Dojos → a dojo → Edit plan (ROADMAP #122): plan, discount (paise), grace, due day, notes.
// Checked on the server (super admin only), written with the server key. Never deletes; adds the row if the dojo has none.
export async function POST(req: Request) {
  const { error: callerError } = await getCaller(['super_admin'])
  if (callerError) return callerError

  const body = await req.json().catch(() => null) as {
    company_id?: unknown; plan_id?: unknown; discount_paise?: unknown; grace_students?: unknown; due_day?: unknown; notes?: unknown
  } | null
  if (!body) return NextResponse.json({ error: 'Bad request' }, { status: 400 })
  const isInt = (v: unknown, min: number, max: number) => Number.isInteger(v) && (v as number) >= min && (v as number) <= max
  if (typeof body.company_id !== 'string' || typeof body.plan_id !== 'string') return NextResponse.json({ error: 'Pick a dojo and a plan.' }, { status: 400 })
  if (!isInt(body.discount_paise, 0, 100_000_000)) return NextResponse.json({ error: 'Discount must be 0 or more (in paise).' }, { status: 400 })
  if (!isInt(body.grace_students, 0, 1000)) return NextResponse.json({ error: 'Grace must be a whole number, 0 or more.' }, { status: 400 })
  if (!isInt(body.due_day, 1, 28)) return NextResponse.json({ error: 'Due day must be 1–28.' }, { status: 400 })
  if (body.notes != null && (typeof body.notes !== 'string' || body.notes.length > 500)) return NextResponse.json({ error: 'Notes: up to 500 characters.' }, { status: 400 })

  const supabaseAdmin = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SECRET_KEY!,
    { auth: { autoRefreshToken: false, persistSession: false } }
  )
  const [{ data: plan }, { data: company }] = await Promise.all([
    supabaseAdmin.from('plans').select('id, is_active').eq('id', body.plan_id).maybeSingle(),
    supabaseAdmin.from('companies').select('id').eq('id', body.company_id).maybeSingle(),
  ])
  if (!plan || !company) return NextResponse.json({ error: 'Dojo or plan not found.' }, { status: 404 })

  const fields = {
    plan_id: body.plan_id, discount_paise: body.discount_paise, grace_students: body.grace_students, due_day: body.due_day,
    notes: typeof body.notes === 'string' && body.notes.trim() ? body.notes.trim() : null,
  }
  const { data, error } = await supabaseAdmin.from('dojo_subscriptions')
    .upsert({ company_id: body.company_id, ...fields }, { onConflict: 'company_id' }).select(SUBSCRIPTION_COLUMNS)
  if (error || !data?.length) {
    console.error('Dojo subscription save error:', error?.message)
    return NextResponse.json({ error: "Couldn't save" }, { status: 500 })
  }
  return NextResponse.json({ ok: true, subscription: data[0] })
}
