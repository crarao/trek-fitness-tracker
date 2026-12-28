// Public (no login), like /api/contact: a parent sends the dojo's form from /join/<code> (ROADMAP #146).
// Saves join_requests rows that wait for the dojo; never creates a student or a login. Everything is checked here
// again with the form's own rules (lib/join-form.ts). The answer never says whether a child is already known.
import { createClient } from '@supabase/supabase-js'
import { NextResponse } from 'next/server'
import { joinPageByCode } from '@/lib/join-server'
import { joinRows, MAX_PER_HOUR, MAX_WAITING } from '@/lib/join-form'
import { latestTodayIso } from '@/lib/member-dates'

const refuse = (error: string, status = 400) => NextResponse.json({ error }, { status })
const TRY_AGAIN = "Couldn't send the form. Please try again in a minute."

export async function POST(request: Request) {
  const body = await request.json().catch(() => null) as Record<string, unknown> | null
  if (!body || typeof body !== 'object') return refuse('Invalid request')
  // Honeypot: people never see this field; bots usually fill it
  if (typeof body.website === 'string' && body.website.trim()) return NextResponse.json({ success: true })
  const formId = body.form_id
  if (typeof formId !== 'string' || !/^[0-9a-f]{8}-([0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(formId)) return refuse('Invalid request')

  const admin = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SECRET_KEY!,
    { auth: { autoRefreshToken: false, persistSession: false } }
  )
  try {
    const page = await joinPageByCode(admin, String(body.code ?? ''))
    if (!page) return refuse('This link no longer works. Ask the dojo for the new one.', 410)
    const checked = joinRows(body, page, latestTodayIso())
    if ('error' in checked) return refuse(checked.error)

    const count = () => admin.from('join_requests').select('id', { count: 'exact', head: true }).eq('company_id', page.companyId)
    const [waiting, lastHour] = await Promise.all([
      count().eq('status', 'waiting'),
      count().gte('created_at', new Date(Date.now() - 3600_000).toISOString()),
    ])
    if (waiting.error || lastHour.error) throw new Error((waiting.error || lastHour.error)!.message)
    if ((waiting.count ?? 0) >= MAX_WAITING || (lastHour.count ?? 0) >= MAX_PER_HOUR) {
      return refuse('The dojo has received many forms. Please try again later, or contact the dojo.', 429)
    }

    // All rows in one insert: a family is saved whole or not at all
    const { error } = await admin.from('join_requests')
      .insert(checked.rows.map(r => ({ ...r, company_id: page.companyId, link_id: page.linkId, form_id: formId })))
    // 23505 = this same form was already saved (a second tap, or the answer got lost on the way back)
    if (error && error.code !== '23505') throw new Error(error.message)
    return NextResponse.json({ success: true })
  } catch (e) {
    console.error('Parent form error:', e instanceof Error ? e.message : e)
    return refuse(TRY_AGAIN, 500)
  }
}
