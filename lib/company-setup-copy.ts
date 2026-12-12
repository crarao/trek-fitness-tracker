// Copy setup: reads and adds a company's belts, class activities and absence message (Super Admin only; RLS lets
// super admin read / add these for any company). Only ever ADDS rows (Rule #1): belts only into a company with
// none, activities only names it doesn't have, the absence message only when it has none. Nothing is updated,
// archived or deleted. The rules are in lib/company-setup.ts (relatedPlan).

import type { SupabaseClient } from '@supabase/supabase-js'
import { relatedPlan, type RelatedPlan } from './company-setup'

type Snapshot = { belts: number | null; activities: string[] | null; template: boolean | null }

// What one company has. A table that can't be read (not set up yet) = null for that part.
async function snapshot(sb: SupabaseClient, companyId: string): Promise<Snapshot> {
  const [belts, acts, tpl] = await Promise.all([
    sb.from('belt_ranks').select('id', { count: 'exact', head: true }).eq('company_id', companyId),
    sb.from('dojo_activities').select('name, is_archived').eq('company_id', companyId),
    sb.from('message_templates').select('id').eq('company_id', companyId).eq('kind', 'absence').limit(1),
  ])
  return {
    belts: belts.error ? null : belts.count ?? 0,
    // Archived activities still count as "has it" for the target (their name is taken); the source copies active ones only
    activities: acts.error ? null : (acts.data || []).map(a => a.name as string),
    template: tpl.error ? null : (tpl.data || []).length > 0,
  }
}

async function activeActivities(sb: SupabaseClient, companyId: string): Promise<string[] | null> {
  const { data, error } = await sb.from('dojo_activities').select('name').eq('company_id', companyId).eq('is_archived', false)
  return error ? null : (data || []).map(a => a.name as string)
}

// What copying from `fromId` would add to `toId` (toId null = a company not created yet: it has nothing)
export async function loadRelatedPlan(sb: SupabaseClient, fromId: string, toId: string | null): Promise<RelatedPlan> {
  const empty: Snapshot = { belts: 0, activities: [], template: false }
  const [src, srcActs, dst] = await Promise.all([snapshot(sb, fromId), activeActivities(sb, fromId), toId ? snapshot(sb, toId) : Promise.resolve(empty)])
  return relatedPlan({ ...src, activities: srcActs }, dst)
}

export type RelatedResult = { belts: number; activities: number; template: boolean; errors: string[] }

// Add them. Works the plan out again first, so a second run (or a retry) adds nothing twice.
export async function copyRelated(sb: SupabaseClient, fromId: string, toId: string): Promise<RelatedResult> {
  const plan = await loadRelatedPlan(sb, fromId, toId)
  const out: RelatedResult = { belts: 0, activities: 0, template: false, errors: [] }

  if (plan.belts) {
    const { data, error } = await sb.from('belt_ranks').select('*').eq('company_id', fromId).order('rank_order')
    if (error) out.errors.push('belts: ' + error.message)
    else {
      // Same belts, same order, colours and gaps; on / off as in the source. Ids, the company and dates are new.
      const rows = (data || []).map(b => {
        const r = { ...(b as Record<string, unknown>) }
        delete r.id; delete r.created_at
        return { ...r, company_id: toId }
      })
      const ins = await sb.from('belt_ranks').upsert(rows, { onConflict: 'company_id,rank_order', ignoreDuplicates: true }).select('id')
      if (ins.error) out.errors.push('belts: ' + ins.error.message)
      else out.belts = ins.data?.length ?? 0
    }
  }

  if (plan.activities.length) {
    const want = new Set(plan.activities)
    const { data, error } = await sb.from('dojo_activities').select('name, description, sort_order, is_default')
      .eq('company_id', fromId).eq('is_archived', false).order('sort_order')
    if (error) out.errors.push('activities: ' + error.message)
    else {
      const rows = (data || []).filter(a => want.has(a.name as string))
        .map(a => ({ company_id: toId, name: a.name, description: a.description, sort_order: a.sort_order, is_default: a.is_default }))
      const ins = await sb.from('dojo_activities').insert(rows).select('id')
      if (ins.error) out.errors.push('activities: ' + ins.error.message)
      else out.activities = ins.data?.length ?? 0
    }
  }

  if (plan.template) {
    const { data, error } = await sb.from('message_templates').select('body').eq('company_id', fromId).eq('kind', 'absence').maybeSingle()
    if (error) out.errors.push('absence message: ' + error.message)
    else if (data?.body) {
      const ins = await sb.from('message_templates')
        .upsert({ company_id: toId, kind: 'absence', body: data.body }, { onConflict: 'company_id,kind', ignoreDuplicates: true }).select('id')
      if (ins.error) out.errors.push('absence message: ' + ins.error.message)
      else out.template = (ins.data?.length ?? 0) > 0
    }
  }
  return out
}

// "Copied 9 belts, 13 activities and the absence message" ('' = nothing added)
export function relatedResultText(r: RelatedResult): string {
  const parts = [
    r.belts ? `${r.belts} belt${r.belts === 1 ? '' : 's'}` : '',
    r.activities ? `${r.activities} activit${r.activities === 1 ? 'y' : 'ies'}` : '',
    r.template ? 'the absence message' : '',
  ].filter(Boolean)
  if (!parts.length) return ''
  return 'Copied ' + (parts.length > 1 ? parts.slice(0, -1).join(', ') + ' and ' + parts[parts.length - 1] : parts[0])
}
