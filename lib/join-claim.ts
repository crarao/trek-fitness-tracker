// Server-only: a parent's form becomes a student once (ROADMAP #146). create-user claims the form just before it makes
// the student, then links it; if the student can't be made the form goes back to waiting. Two people approving the
// same form at the same moment: the second claim finds nothing and is refused.
import type { SupabaseClient } from '@supabase/supabase-js'

export const FORM_HANDLED = 'This form was already added or declined. Open Parent form to see what is waiting.'
const STALE_MINUTES = 5   // claimed but no student after this long: the server stopped half way, it can be claimed again

export const stillOpen = () =>
  `status.eq.waiting,and(status.eq.approved,profile_id.is.null,decided_at.lt."${new Date(Date.now() - STALE_MINUTES * 60_000).toISOString()}")`

export async function claimForm(admin: SupabaseClient, formId: string, companyId: string, userId: string): Promise<'ok' | 'handled' | 'failed'> {
  const { data, error } = await admin.from('join_requests')
    .update({ status: 'approved', decided_by: userId, decided_at: new Date().toISOString() })
    .eq('id', formId).eq('company_id', companyId).or(stillOpen()).select('id')
  if (error) { console.error('Form claim error:', error.message); return 'failed' }
  return data?.length ? 'ok' : 'handled'
}

export async function releaseForm(admin: SupabaseClient, formId: string) {
  const { error } = await admin.from('join_requests').update({ status: 'waiting', decided_by: null, decided_at: null })
    .eq('id', formId).is('profile_id', null)
  if (error) console.error('Form release error:', error.message)
}

export async function linkForm(admin: SupabaseClient, formId: string, profileId: string): Promise<boolean> {
  const { error } = await admin.from('join_requests').update({ profile_id: profileId }).eq('id', formId)
  if (error) console.error('Form link error:', error.message)
  return !error
}
