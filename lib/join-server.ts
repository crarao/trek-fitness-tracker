// Server-only (server key): what a parent's form page may show for one code (ROADMAP #146). Never anything about
// other students. Used by /join/<code> and /api/join, so a link that is off or replaced is refused in both.
import type { SupabaseClient } from '@supabase/supabase-js'
import { type Country, normalizeCountry } from './locale'
import { isDojo } from './labels'
import { companyOff } from './company-type'
import { beltLabel, beltOptions, gradingOn, type BeltRank } from './belts'
import { type Batch, BATCH_COLUMNS, sortBatches } from './batches'
import { validCode } from './join-form'
import { isMissingTable } from './delete-records'

export type JoinPage = {
  linkId: string
  companyId: string
  dojo: { name: string; logo_url: string | null; logo_dark: boolean; country: Country }
  branches: { id: string; name: string }[]
  batches: Pick<Batch, 'id' | 'branch_id' | 'name' | 'days' | 'start_time' | 'end_time'>[]
  belts: { id: string; label: string }[]
}

// null = no such link, switched off, replaced, or the dojo is not active. A failed read throws.
export async function joinPageByCode(admin: SupabaseClient, code: string): Promise<JoinPage | null> {
  if (!validCode(code)) return null
  const link = await admin.from('join_links').select('id, company_id').eq('code', code).eq('is_on', true).is('replaced_at', null).maybeSingle()
  if (link.error) {
    if (isMissingTable(link.error)) return null
    throw new Error(`Join link read failed: ${link.error.message}`)
  }
  if (!link.data) return null
  const companyId = link.data.company_id as string
  const [company, branches, batches] = await Promise.all([
    admin.from('companies').select('*').eq('id', companyId).single(),
    admin.from('branches').select('id, name').eq('company_id', companyId).eq('is_archived', false).order('created_at'),
    admin.from('batches').select(BATCH_COLUMNS).eq('company_id', companyId).eq('is_archived', false),
  ])
  const failed = company.error || branches.error || batches.error
  if (failed) throw new Error(`Join form read failed: ${failed.message}`)
  const co = company.data
  if (companyOff(co) || !isDojo(co.business_type)) return null
  let ranks: BeltRank[] = []
  if (gradingOn(co)) {
    const res = await admin.from('belt_ranks').select('*').eq('company_id', companyId)
    if (res.error) throw new Error(`Join form read failed: ${res.error.message}`)
    ranks = beltOptions(res.data as BeltRank[])
  }
  const open = new Set((branches.data || []).map(b => b.id))
  return {
    linkId: link.data.id, companyId,
    dojo: { name: co.name || '', logo_url: co.logo_url || null, logo_dark: !!co.logo_needs_dark_bg, country: normalizeCountry(co.country) },
    branches: branches.data || [],
    batches: sortBatches((batches.data || []) as Batch[]).filter(b => open.has(b.branch_id))
      .map(({ id, branch_id, name, days, start_time, end_time }) => ({ id, branch_id, name, days, start_time, end_time })),
    belts: ranks.map(r => ({ id: r.id, label: beltLabel(r) })),
  }
}
