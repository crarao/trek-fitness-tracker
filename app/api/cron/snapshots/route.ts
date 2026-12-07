import { createClient } from '@supabase/supabase-js'
import { NextResponse, type NextRequest } from 'next/server'

// Daily student-count snapshot (ROADMAP #122): Vercel Cron calls this at 18:35 UTC = 00:05 IST (vercel.json).
// Vercel sends "Authorization: Bearer <CRON_SECRET>" when the CRON_SECRET env var is set; anything else is refused,
// and with no CRON_SECRET set the route refuses every call. It calls take_student_count_snapshots() with the
// server key (the function is callable by the service role only). Safe to run twice: one row per dojo per day.
export async function GET(req: NextRequest) {
  const secret = process.env.CRON_SECRET
  if (!secret || req.headers.get('authorization') !== `Bearer ${secret}`) {
    return NextResponse.json({ error: 'Not allowed' }, { status: 401 })
  }
  const supabaseAdmin = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SECRET_KEY!,
    { auth: { autoRefreshToken: false, persistSession: false } }
  )
  const { data, error } = await supabaseAdmin.rpc('take_student_count_snapshots')
  if (error) {
    console.error('Snapshot cron error:', error.message)
    return NextResponse.json({ error: 'Snapshot failed' }, { status: 500 })
  }
  return NextResponse.json({ ok: true, dojos: data })
}
