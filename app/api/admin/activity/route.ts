import { createClient } from '@supabase/supabase-js'
import { NextResponse } from 'next/server'
import { getCaller } from '@/lib/auth-server'
import { countUsage, type CountInput } from '@/lib/admin-activity'

// Super admin dashboard: is each gym really using the app?
// Returns, per company, (1) everyday work from the last 60 days that the super admin's browser
// can't read (sessions logged, attendance marked, classes logged, grading results, certificates entered,
// fee payments, leads added / updated),
// (2) the most recent sign-in of any of its logins and (3) activity counts (ROADMAP #129,
// lib/admin-activity.ts countUsage: classes / present marks / sessions this week vs last, gradings in
// 30 days, staff and their last sign-in). Work done by a super admin login (demos, setup) is left out.
// Read-only; returns only company ids, dates and counts. Nothing is logged: all counted from existing rows.

type Res<T> = { data: T[] | null; error: { message: string } | null }

// Supabase returns at most 1,000 rows per read: page through (ordered by id so pages don't overlap)
async function readAll<T>(page: (from: number, to: number) => PromiseLike<Res<T>>): Promise<T[] | null> {
  const rows: T[] = []
  for (let from = 0; from < 200000; from += 1000) {
    const { data, error } = await page(from, from + 999)
    if (error) return rows.length ? rows : null
    rows.push(...(data || []))
    if (!data || data.length < 1000) break
  }
  return rows
}

export async function GET() {
  const { error: callerError } = await getCaller(['super_admin'])
  if (callerError) return callerError

  const db = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SECRET_KEY!,
    { auth: { autoRefreshToken: false, persistSession: false } }
  )

  // Every login's company and role (super admins have no company)
  const profiles = await readAll<{ id: string; company_id: string | null; role: string; archived_at: string | null }>(
    (a, b) => db.from('profiles').select('id, company_id, role, archived_at').order('id').range(a, b))
  if (!profiles) return NextResponse.json({ error: 'Could not read profiles' }, { status: 500 })
  const companyOf = new Map<string, string>()
  const superAdmins = new Set<string>()
  for (const p of profiles) {
    if (p.role === 'super_admin') superAdmins.add(p.id)
    else if (p.company_id) companyOf.set(p.id, p.company_id)
  }
  const byMe = (id?: string | null) => !!id && superAdmins.has(id)

  const now = Date.now()
  const since = new Date(now - 60 * 86400000).toISOString()
  const sinceDay = since.slice(0, 10)
  const work: { company_id: string; created_at: string }[] = []

  // Each read is optional: a table that isn't there yet (or fails) just adds nothing.
  const [sessions, attendance, batchClasses, leads, exams, certificates, payments] = await Promise.all([
    readAll<CountInput['sessions'][number]>((a, b) => db.from('logged_sessions')
      .select('id, client_id, logged_by, created_at').gte('created_at', since).order('id').range(a, b)),
    readAll<CountInput['attendance'][number] & { marked_at: string }>((a, b) => db.from('attendance')
      .select('id, company_id, batch_id, class_date, present, marked_by, marked_at').gte('marked_at', since).order('id').range(a, b)),
    readAll<CountInput['batchClasses'][number]>((a, b) => db.from('batch_classes')
      .select('id, company_id, batch_id, class_date, logged_at, logged_by').not('logged_at', 'is', null)
      .gte('class_date', sinceDay).order('id').range(a, b)),
    readAll<{ company_id: string; created_by: string | null; updated_at: string }>((a, b) => db.from('leads')
      .select('id, company_id, created_by, updated_at').gte('updated_at', since).order('id').range(a, b)),
    // Grading results: the exam is completed (results saved) and its last change is the save
    readAll<{ id: string; company_id: string; updated_at: string }>((a, b) => db.from('grading_exams')
      .select('id, company_id, updated_at').eq('status', 'completed').gte('updated_at', since).order('id').range(a, b)),
    // Certificates entered (student_certificates, ROADMAP #127)
    readAll<NonNullable<CountInput['certificates']>[number]>((a, b) => db.from('student_certificates')
      .select('id, company_id, entered_at, entered_by').gte('entered_at', since).order('id').range(a, b)),
    // Fee payments (Payments v1, #139): counts only, amounts are never read. Not the ones from before receipts, not void
    readAll<NonNullable<CountInput['payments']>[number]>((a, b) => db.from('fee_receipts')
      .select('id, company_id, created_at, created_by, mode_ref').eq('legacy', false).is('voided_at', null)
      .gte('created_at', since).order('id').range(a, b)),
  ])

  for (const s of sessions || []) {
    const c = companyOf.get(s.client_id)
    if (c && !byMe(s.logged_by)) work.push({ company_id: c, created_at: s.created_at })
  }
  for (const a of attendance || []) {
    if (a.company_id && a.marked_at && !byMe(a.marked_by)) work.push({ company_id: a.company_id, created_at: a.marked_at })
  }
  for (const b of batchClasses || []) {
    if (b.logged_at && !byMe(b.logged_by)) work.push({ company_id: b.company_id, created_at: b.logged_at })
  }
  for (const c of certificates || []) {
    if (!byMe(c.entered_by)) work.push({ company_id: c.company_id, created_at: c.entered_at })
  }
  for (const p of payments || []) {
    if (!byMe(p.created_by)) work.push({ company_id: p.company_id, created_at: p.created_at })
  }
  for (const l of leads || []) {
    if (l.company_id && l.updated_at && !byMe(l.created_by)) work.push({ company_id: l.company_id, created_at: l.updated_at })
  }

  // One row per student result on those exams (removed students left out)
  let gradings: CountInput['gradings'] = null
  if (exams) {
    gradings = []
    const examById = new Map(exams.map(e => [e.id, e]))
    const ids = [...examById.keys()]
    for (let i = 0; i < ids.length; i += 100) {
      const { data, error } = await db.from('grading_exam_candidates').select('*').in('exam_id', ids.slice(i, i + 100))
      if (error) { gradings = null; break }
      for (const r of (data || []) as { exam_id: string; result: string | null; removed_at?: string | null }[]) {
        const e = examById.get(r.exam_id)
        if (e && r.result && !r.removed_at) gradings.push({ company_id: e.company_id, done_at: e.updated_at })
      }
    }
    for (const e of exams) work.push({ company_id: e.company_id, created_at: e.updated_at })
  }

  // Latest sign-in per company (Supabase records a password login, not an app that stays logged in)
  const lastLogin: Record<string, string> = {}
  const lastSignIn = new Map<string, string>()
  for (let page = 1; page <= 50; page++) {
    const { data, error } = await db.auth.admin.listUsers({ page, perPage: 1000 })
    if (error) break
    for (const u of data.users) {
      if (u.last_sign_in_at) lastSignIn.set(u.id, u.last_sign_in_at)
      const c = companyOf.get(u.id)
      if (c && u.last_sign_in_at && (!lastLogin[c] || u.last_sign_in_at > lastLogin[c])) lastLogin[c] = u.last_sign_in_at
    }
    if (data.users.length < 1000) break
  }

  const counts = countUsage({
    now, companyOf, superAdmins, lastSignIn,
    staff: profiles
      .filter(p => p.company_id && ['company_admin', 'partner', 'coach'].includes(p.role))
      .map(p => ({ id: p.id, company_id: p.company_id!, archived_at: p.archived_at })),
    attendance: attendance || [],
    batchClasses: batchClasses || [],
    sessions: sessions || [],
    gradings,
    certificates,
    payments,
  })

  return NextResponse.json({ work, lastLogin, counts })
}
