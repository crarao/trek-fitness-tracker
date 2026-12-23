import { createClient } from '@supabase/supabase-js'
import { NextResponse } from 'next/server'
import { getCaller } from '@/lib/auth-server'
import { deleteCompanyFiles, deleteCompanyReceipts, deleteCompanyTables } from '@/lib/delete-records'

export async function POST(request: Request) {
  const supabaseAdmin = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SECRET_KEY!,
    { auth: { autoRefreshToken: false, persistSession: false } }
  )

  const { company_id } = await request.json()
  if (!company_id) return NextResponse.json({ error: 'company_id required' }, { status: 400 })

  // Only the platform owner can delete a company
  const { error: callerError } = await getCaller(['super_admin'])
  if (callerError) return callerError

  // Every step is checked: before this, a failed step was ignored and the route
  // still answered success, so the company stayed on the list after "deleted".
  const fail = (step: string, err: { message?: string } | null) => {
    console.error('delete-company', step, err)
    return NextResponse.json({ error: `Could not delete ${step}: ${err?.message || 'unknown error'}` }, { status: 500 })
  }

  // The company must exist before anything is deleted
  const { data: company, error: companyReadError } = await supabaseAdmin
    .from('companies').select('id').eq('id', company_id).maybeSingle()
  if (companyReadError) return fail('the company (read)', companyReadError)
  if (!company) return NextResponse.json({ error: 'Company not found' }, { status: 404 })

  // Get all profile IDs for this company
  const { data: profiles, error: profilesReadError } = await supabaseAdmin
    .from('profiles')
    .select('id')
    .eq('company_id', company_id)
  if (profilesReadError) return fail('members (read)', profilesReadError)

  const profileIds = profiles?.map(p => p.id) || []

  // Clean up all user data before deleting profiles
  if (profileIds.length) {
    const { data: sessions, error: sessionsReadError } = await supabaseAdmin
      .from('logged_sessions')
      .select('id')
      .in('client_id', profileIds)
    if (sessionsReadError) return fail('sessions (read)', sessionsReadError)

    const sessionIds = sessions?.map(s => s.id) || []
    if (sessionIds.length) {
      const { error } = await supabaseAdmin.from('session_feedback').delete().in('session_id', sessionIds)
      if (error) return fail('session feedback', error)
    }

    const { error: sessionsError } = await supabaseAdmin.from('logged_sessions').delete().in('client_id', profileIds)
    if (sessionsError) return fail('sessions', sessionsError)
    const { error: plansError } = await supabaseAdmin.from('weekly_plans').delete().in('client_id', profileIds)
    if (plansError) return fail('plans', plansError)
  }

  // Payment lines, receipts and receipt counters (approved by Anand, 22 Dec): they point at memberships and members.
  // Skipped while the tables don't exist yet; any other error stops here.
  const receiptsFailed = await deleteCompanyReceipts(supabaseAdmin, company_id)
  if (receiptsFailed) return fail(receiptsFailed.step, receiptsFailed.error)

  const { error: membershipsError } = await supabaseAdmin.from('memberships').delete().eq('company_id', company_id)
  if (membershipsError) return fail('memberships', membershipsError)

  // Newer tables whose company link doesn't cascade, incl. staff attendance (COMPANY_TABLES), before members
  const tableFailed = await deleteCompanyTables(supabaseAdmin, company_id)
  if (tableFailed) return fail(tableFailed.step, tableFailed.error)

  // Coach profiles and the gym's own plan templates (approved by Anand, 18 Dec).
  // Global templates (company_id null) are never touched.
  const { data: templates, error: templatesReadError } = await supabaseAdmin
    .from('plan_templates').select('id').eq('company_id', company_id)
  if (templatesReadError) return fail('plan templates (read)', templatesReadError)
  const templateIds = templates?.map(t => t.id) || []
  if (templateIds.length) {
    const { error } = await supabaseAdmin.from('plan_template_days').delete().in('template_id', templateIds)
    if (error) return fail('plan template days', error)
  }
  for (const table of ['plan_templates', 'coach_profiles']) {
    const { error } = await supabaseAdmin.from(table).delete().eq('company_id', company_id)
    if (error) return fail(table.replace(/_/g, ' '), error)
  }
  const { error: profilesError } = await supabaseAdmin.from('profiles').delete().eq('company_id', company_id)
  if (profilesError) return fail('members', profilesError)

  // Delete auth users after profiles are gone
  const authResults = await Promise.all(profileIds.map(id => supabaseAdmin.auth.admin.deleteUser(id)))
  const authError = authResults.find(r => r.error)?.error
  if (authError) return fail('logins', authError)

  // Logo, banner and staff photos (approved by Anand, 23 Dec). Before the company row, so a failure can be tried again
  const filesError = await deleteCompanyFiles(supabaseAdmin, company_id)
  if (filesError) return fail('pictures', filesError)

  const { data: deleted, error: companyError } = await supabaseAdmin
    .from('companies').delete().eq('id', company_id).select('id')
  if (companyError) return fail('the company', companyError)
  if (!deleted?.length) return fail('the company', { message: 'no row was removed' })

  return NextResponse.json({ success: true })
}
