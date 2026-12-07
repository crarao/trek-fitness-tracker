import { createClient } from '@supabase/supabase-js'
import { NextResponse } from 'next/server'
import { getCaller } from '@/lib/auth-server'

// Super Admin → Dojos → "Take snapshot now" (ROADMAP #122): the same function as the daily cron, today (IST).
// Checked on the server: super admin only. Re-running the same day updates that day's rows (one per dojo).
export async function POST() {
  const { error: callerError } = await getCaller(['super_admin'])
  if (callerError) return callerError
  const supabaseAdmin = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SECRET_KEY!,
    { auth: { autoRefreshToken: false, persistSession: false } }
  )
  const { data, error } = await supabaseAdmin.rpc('take_student_count_snapshots')
  if (error) {
    console.error('Snapshot now error:', error.message)
    return NextResponse.json({ error: "Couldn't take the snapshot" }, { status: 500 })
  }
  return NextResponse.json({ ok: true, dojos: data })
}
