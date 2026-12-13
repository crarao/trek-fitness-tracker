'use client'

// Super Admin → Plans (13 Dec, plans and tiers; supabase/migrations/20261213090000_plans_tiers.sql,
// rules in lib/plan-catalogue.ts). The plan catalogue: price, students, pack, managers, founding spots used / total.
// Add / edit / archive (never delete). Editing a plan does NOT change schools already on it: the banner lists them
// and each one is applied from its own Plan tab (/admin?company=<id>&tab=plan), with the confirm sheet.
// Access: proxy.ts lets only super_admin open /admin/*; RLS lets only super admin read or write plan_catalogue.

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { supabase } from '@/lib/supabase'
import { BUSINESS_TYPES, businessTypeLabel } from '@/lib/labels'
import { formatPaise, rupeesToPaise } from '@/lib/billing-plans'
import {
  type CataloguePlan, type CompanyPlan, type Control, PLAN_SWITCHES, SWITCH_GROUPS, featuresFromControls, founderSpotsUsed,
  customDiffs, codeFromName, planCodeProblem } from '@/lib/plan-catalogue'
import { COMPANY_PLAN_COLUMNS } from '@/app/admin/company-plan'

type Company = { id: string; name: string; is_test?: boolean | null; is_active?: boolean | null; [key: string]: unknown }

type Draft = {
  id: string | null
  name: string; code: string; audience: CataloguePlan['audience']; types: string[]
  base_students: string; base_price: string; addon_size: string; addon_price: string
  founder_price: string; founder_slots: string; sort_order: string
  controls: Record<string, Control>
  partner_limit: string          // '' = plan leaves it alone
  branch_limit: string           // '' = leave alone, 'none' = no limit, else a number
  sensei_limit: string           // v3: same as branch_limit ('' / 'none' / a number)
}

const INPUT = 'w-full bg-gray-800 text-white rounded-lg px-3 py-2 outline-none focus:ring-2 focus:ring-orange-500 border border-gray-700 text-sm'
const LABEL = 'text-[11px] text-gray-500 mb-1 block uppercase tracking-wider'
const rupees = (p: number | null | undefined) => (p == null ? '' : String(p / 100))

const emptyDraft = (sort: number): Draft => ({
  id: null, name: '', code: '', audience: 'school', types: [], base_students: '', base_price: '', addon_size: '25', addon_price: '',
  founder_price: '', founder_slots: '', sort_order: String(sort), controls: {}, partner_limit: '', branch_limit: '', sensei_limit: '',
})
const toDraft = (p: CataloguePlan): Draft => ({
  id: p.id, name: p.name, code: p.code, audience: p.audience, types: p.business_types ?? [],
  base_students: String(p.base_students), base_price: rupees(p.base_price_paise), addon_size: p.addon_size == null ? '' : String(p.addon_size),
  addon_price: rupees(p.addon_price_paise), founder_price: rupees(p.founder_price_paise),
  founder_slots: p.founder_slots == null ? '' : String(p.founder_slots), sort_order: String(p.sort_order),
  controls: Object.fromEntries(Object.entries(p.features || {}).map(([k, v]) => [k, v ? 'on' : 'off'])),
  partner_limit: 'partner_limit' in (p.limits || {}) ? String(p.limits.partner_limit ?? 0) : '',
  branch_limit: 'branch_limit' in (p.limits || {}) ? (p.limits.branch_limit == null ? 'none' : String(p.limits.branch_limit)) : '',
  sensei_limit: 'sensei_limit' in (p.limits || {}) ? (p.limits.sensei_limit == null ? 'none' : String(p.limits.sensei_limit)) : '',
})

// Draft → row, or an error message
function draftRow(d: Draft): Record<string, unknown> | string {
  const name = d.name.trim().replace(/\s+/g, ' ')
  if (!name) return 'Name the plan'
  const code = d.id ? d.code : (d.code.trim() || codeFromName(name))
  const codeProblem = planCodeProblem(code)
  if (codeProblem) return codeProblem
  const int = (t: string) => (t.trim() === '' ? null : /^\d+$/.test(t.trim()) ? Number(t.trim()) : NaN)
  const base = int(d.base_students)
  if (base == null || Number.isNaN(base)) return 'Students: a whole number'
  const price = rupeesToPaise(d.base_price)
  if (price == null) return 'Price: rupees, e.g. 3000'
  const addonSize = int(d.addon_size)
  if (Number.isNaN(addonSize)) return 'Pack size: a whole number, or empty for no packs'
  const addonPrice = d.addon_price.trim() ? rupeesToPaise(d.addon_price) : null
  if (d.addon_price.trim() && addonPrice == null) return 'Pack price: rupees'
  if (addonSize != null && addonPrice == null) return 'Pack price: needed with a pack size'
  const founderPrice = d.founder_price.trim() ? rupeesToPaise(d.founder_price) : null
  if (d.founder_price.trim() && founderPrice == null) return 'Founding price: rupees'
  const founderSlots = int(d.founder_slots)
  if (Number.isNaN(founderSlots)) return 'Founding spots: a whole number, or empty'
  const sort = int(d.sort_order)
  if (sort == null || Number.isNaN(sort)) return 'Order: a whole number'
  const limits: Record<string, number | null> = {}
  if (d.partner_limit.trim() !== '') {
    const n = int(d.partner_limit)
    if (n == null || Number.isNaN(n)) return 'Managers: a whole number, or empty to leave it alone'
    limits.partner_limit = n
  }
  if (d.branch_limit === 'none') limits.branch_limit = null
  else if (d.branch_limit.trim() !== '') {
    const n = int(d.branch_limit)
    if (n == null || Number.isNaN(n)) return 'Branch limit: a whole number'
    limits.branch_limit = n
  }
  if (d.sensei_limit === 'none') limits.sensei_limit = null
  else if (d.sensei_limit.trim() !== '') {
    const n = int(d.sensei_limit)
    if (n == null || Number.isNaN(n)) return "Senseis: a whole number, 'none' or empty"
    limits.sensei_limit = n
  }
  return {
    name, code, audience: d.audience, business_types: d.types.length ? d.types : null,
    base_students: base, base_price_paise: price, addon_size: addonSize, addon_price_paise: addonSize == null ? null : addonPrice,
    founder_price_paise: founderPrice, founder_slots: founderPrice == null ? null : founderSlots,
    sort_order: sort, features: featuresFromControls(d.controls), limits, updated_at: new Date().toISOString(),
  }
}

export default function AdminPlansPage() {
  const [plans, setPlans] = useState<CataloguePlan[] | null>(null)
  const [openRows, setOpenRows] = useState<CompanyPlan[]>([])
  const [companies, setCompanies] = useState<Company[]>([])
  const [loadError, setLoadError] = useState('')
  const [draft, setDraft] = useState<Draft | null>(null)
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  const [changedPlanId, setChangedPlanId] = useState<string | null>(null)
  const [msg, setMsg] = useState('')

  const load = async () => {
    const [p, r, c] = await Promise.all([
      supabase.from('plan_catalogue').select('*').order('sort_order'),
      supabase.from('company_plans').select(COMPANY_PLAN_COLUMNS).is('ends_on', null),
      supabase.from('companies').select('*').order('name'),
    ])
    const err = p.error || r.error || c.error
    if (err) {
      setLoadError(/relation|does not exist|schema cache/i.test(err.message)
        ? 'Not set up yet: run supabase/migrations/20261213090000_plans_tiers.sql in this project.'
        : `Couldn't load: ${err.message}`)
      setPlans([])
      return
    }
    setPlans((p.data || []) as CataloguePlan[])
    setOpenRows((r.data || []) as CompanyPlan[])
    setCompanies((c.data || []) as Company[])
    setLoadError('')
  }
  useEffect(() => { void load() }, []) // eslint-disable-line react-hooks/set-state-in-effect -- load sets state after its reads

  const save = async () => {
    if (!draft) return
    const row = draftRow(draft)
    if (typeof row === 'string') { setError(row); return }
    setSaving(true)
    const res = draft.id
      ? await supabase.from('plan_catalogue').update(row).eq('id', draft.id).select('id')
      : await supabase.from('plan_catalogue').insert(row).select('id')
    setSaving(false)
    if (res.error || !res.data?.length) {
      setError(res.error?.code === '23505' ? 'That code is already used by another plan.' : `Couldn't save: ${res.error?.message ?? 'not allowed'}`)
      return
    }
    setChangedPlanId(draft.id)
    setMsg(`✓ ${row.name as string} saved`)
    setDraft(null)
    setError('')
    await load()
  }

  const setArchived = async (p: CataloguePlan, archived: boolean) => {
    const { data, error: e } = await supabase.from('plan_catalogue')
      .update({ archived_at: archived ? new Date().toISOString() : null, updated_at: new Date().toISOString() }).eq('id', p.id).select('id')
    if (e || !data?.length) { setMsg(`Couldn't ${archived ? 'archive' : 'restore'}: ${e?.message ?? 'not allowed'}`); return }
    setMsg(`✓ ${p.name} ${archived ? 'archived (schools on it keep it)' : 'restored'}`)
    await load()
  }

  const onPlan = (planId: string) => openRows.filter(r => r.plan_id === planId)
  const companyById = new Map(companies.map(c => [c.id, c]))
  const changedPlan = plans?.find(p => p.id === changedPlanId) ?? null
  const changedSchools = changedPlan ? onPlan(changedPlan.id) : []

  return (
    <div className="min-h-screen bg-gray-950 text-white">
      <div className="bg-gray-900 border-b border-gray-800 px-4 sm:px-6 py-4">
        <div className="max-w-5xl mx-auto flex items-center gap-3 flex-wrap">
          <Link href="/admin" className="text-sm text-gray-400 hover:text-white py-2">← Super Admin</Link>
          <h1 className="text-xl font-bold flex-1">Plans</h1>
          {!loadError && plans && (
            <button type="button" data-testid="plan-add" onClick={() => { setDraft(emptyDraft((plans.at(-1)?.sort_order ?? 0) + 10)); setError(''); setMsg('') }}
              className="min-h-[44px] px-4 rounded-xl bg-orange-500 hover:bg-orange-400 text-sm font-semibold">+ Add plan</button>
          )}
        </div>
      </div>

      <div className="max-w-5xl mx-auto px-4 sm:px-6 py-5 space-y-4">
        <p className="text-xs text-gray-500">We charge by students only: managers, senseis and branches are plan limits, never priced per login. Prices are per month. Editing a plan never changes schools already on it.</p>
        {msg && <p className={`text-sm ${msg.startsWith('✓') ? 'text-green-400' : 'text-red-400'}`} role="status">{msg}</p>}
        {loadError && <p className="text-sm text-amber-300" data-testid="plans-not-set-up">{loadError}</p>}

        {changedPlan && changedSchools.length > 0 && (
          <div className="bg-sky-950/40 border border-sky-900 rounded-2xl px-4 py-3 space-y-2" data-testid="plan-changed-banner">
            <p className="text-sm text-sky-200">{changedSchools.length} school{changedSchools.length === 1 ? ' is' : 's are'} on {changedPlan.name}. Apply the changes to them? Each one opens its Plan tab with the list of changes.</p>
            <ul className="text-sm space-y-1">
              {changedSchools.map(r => (
                <li key={r.id}><Link href={`/admin?company=${r.company_id}&tab=plan`} className="text-orange-300 hover:text-orange-200">{companyById.get(r.company_id)?.name ?? r.company_id} →</Link></li>
              ))}
            </ul>
            <button type="button" onClick={() => setChangedPlanId(null)} className="text-xs text-gray-400">Not now</button>
          </div>
        )}

        {draft && (
          <div className="bg-gray-900 border border-gray-800 rounded-2xl p-4 space-y-4" data-testid="plan-form">
            <p className="text-sm font-semibold">{draft.id ? `Edit ${draft.name}` : 'New plan'}</p>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <div className="col-span-2"><label className={LABEL}>Name</label>
                <input value={draft.name} maxLength={60} onChange={e => setDraft({ ...draft, name: e.target.value })} className={INPUT} data-testid="plan-name" /></div>
              <div><label className={LABEL}>Code</label>
                <input value={draft.id ? draft.code : draft.code || codeFromName(draft.name)} disabled={!!draft.id}
                  onChange={e => setDraft({ ...draft, code: e.target.value.toLowerCase() })} className={`${INPUT} disabled:opacity-50`} /></div>
              <div><label className={LABEL}>Who</label>
                <select value={draft.audience} onChange={e => setDraft({ ...draft, audience: e.target.value as Draft['audience'] })} className={INPUT}>
                  <option value="individual">Individual coach / master</option><option value="school">School (with staff)</option><option value="any">Any</option>
                </select></div>
              <div><label className={LABEL}>Students</label><input inputMode="numeric" value={draft.base_students} onChange={e => setDraft({ ...draft, base_students: e.target.value })} className={INPUT} data-testid="plan-students" /></div>
              <div><label className={LABEL}>Price ₹ / month</label><input inputMode="decimal" value={draft.base_price} onChange={e => setDraft({ ...draft, base_price: e.target.value })} className={INPUT} data-testid="plan-base-price" /></div>
              <div><label className={LABEL}>Pack: students</label><input inputMode="numeric" value={draft.addon_size} placeholder="no packs" onChange={e => setDraft({ ...draft, addon_size: e.target.value })} className={INPUT} /></div>
              <div><label className={LABEL}>Pack: ₹</label><input inputMode="decimal" value={draft.addon_price} onChange={e => setDraft({ ...draft, addon_price: e.target.value })} className={INPUT} /></div>
              <div><label className={LABEL}>Founding ₹</label><input inputMode="decimal" value={draft.founder_price} placeholder="none" onChange={e => setDraft({ ...draft, founder_price: e.target.value })} className={INPUT} /></div>
              <div><label className={LABEL}>Founding spots</label><input inputMode="numeric" value={draft.founder_slots} placeholder="no limit" onChange={e => setDraft({ ...draft, founder_slots: e.target.value })} className={INPUT} /></div>
              <div><label className={LABEL}>Order</label><input inputMode="numeric" value={draft.sort_order} onChange={e => setDraft({ ...draft, sort_order: e.target.value })} className={INPUT} /></div>
            </div>
            <div>
              <p className={LABEL}>Business types <span className="normal-case text-gray-600">none ticked = any</span></p>
              <div className="flex flex-wrap gap-3">
                {BUSINESS_TYPES.map(t => (
                  <label key={t.value} className="text-sm text-gray-300 flex items-center gap-1.5">
                    <input type="checkbox" className="accent-orange-500" checked={draft.types.includes(t.value)}
                      onChange={e => setDraft({ ...draft, types: e.target.checked ? [...draft.types, t.value] : draft.types.filter(x => x !== t.value) })} />
                    {t.label}
                  </label>
                ))}
              </div>
            </div>
            <div className="space-y-3">
              <p className={LABEL}>Features <span className="normal-case text-gray-600">Leave alone = the plan doesn&apos;t touch that switch</span></p>
              {SWITCH_GROUPS.map(g => {
                const rows = PLAN_SWITCHES.filter(s => s.group === g.key)
                if (!rows.length) return null
                return (
                  <div key={g.key} className="bg-gray-800/40 border border-gray-800 rounded-xl p-3 space-y-2">
                    <p className="text-xs text-gray-400">{g.label}</p>
                    {rows.map(sw => sw.kind === 'bool' ? (
                      <div key={sw.key} className="flex items-center justify-between gap-3">
                        <span className="text-sm text-gray-200">{sw.label}{sw.onlyFor ? <span className="text-xs text-gray-500"> ({sw.onlyFor.map(businessTypeLabel).join(', ')} only)</span> : null}</span>
                        <select value={draft.controls[sw.key] ?? 'skip'} aria-label={sw.label} data-testid={`plan-control-${sw.key}`}
                          onChange={e => setDraft({ ...draft, controls: { ...draft.controls, [sw.key]: e.target.value as Control } })}
                          className="bg-gray-800 text-white rounded-lg px-2 py-1 border border-gray-700 text-xs">
                          <option value="skip">Leave alone</option><option value="on">On</option><option value="off">Off</option>
                        </select>
                      </div>
                    ) : (
                      <div key={sw.key} className="flex items-center justify-between gap-3">
                        <span className="text-sm text-gray-200">{sw.label}</span>
                        {sw.key === 'sensei_limit' ? (
                          <input value={draft.sensei_limit} placeholder="leave alone" aria-label={sw.label} data-testid="plan-sensei-limit"
                            onChange={e => setDraft({ ...draft, sensei_limit: e.target.value })}
                            className="w-28 bg-gray-800 text-white rounded-lg px-2 py-1 border border-gray-700 text-xs" title="A number, 'none' = no limit, empty = leave alone" />
                        ) : sw.key === 'branch_limit' ? (
                          <input value={draft.branch_limit} placeholder="leave alone" aria-label={sw.label}
                            onChange={e => setDraft({ ...draft, branch_limit: e.target.value })}
                            className="w-28 bg-gray-800 text-white rounded-lg px-2 py-1 border border-gray-700 text-xs" title="A number, 'none' = no limit, empty = leave alone" />
                        ) : (
                          <input value={draft.partner_limit} placeholder="leave alone" inputMode="numeric" aria-label={sw.label} data-testid="plan-partner-limit"
                            onChange={e => setDraft({ ...draft, partner_limit: e.target.value })}
                            className="w-28 bg-gray-800 text-white rounded-lg px-2 py-1 border border-gray-700 text-xs" />
                        )}
                      </div>
                    ))}
                  </div>
                )
              })}
              <p className="text-xs text-gray-500">Branch limit: a number, &quot;none&quot; for no limit, or empty to leave it alone.</p>
            </div>
            {error && <p className="text-sm text-red-400" role="alert">{error}</p>}
            <div className="flex gap-2">
              <button type="button" onClick={save} disabled={saving} data-testid="plan-save"
                className="px-4 py-2 rounded-xl bg-orange-500 hover:bg-orange-400 disabled:opacity-50 text-sm font-semibold">{saving ? 'Saving…' : 'Save plan'}</button>
              <button type="button" onClick={() => { setDraft(null); setError('') }} className="px-3 text-sm text-gray-400">Cancel</button>
            </div>
          </div>
        )}

        {plans === null ? (
          <p className="text-sm text-gray-500">Loading…</p>
        ) : (
          <div className="space-y-2" data-testid="page-admin-plans">
            {plans.map(p => {
              const rows = onPlan(p.id)
              const custom = rows.filter(r => customDiffs(companyById.get(r.company_id), p, r).length > 0).length
              const used = founderSpotsUsed(openRows, p.id)
              return (
                <div key={p.id} data-testid="plan-row" data-code={p.code}
                  className={`bg-gray-900 border border-gray-800 rounded-2xl px-4 py-3 ${p.archived_at ? 'opacity-60' : ''}`}>
                  <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                    <p className="text-sm font-semibold">{p.name}{p.archived_at ? ' · archived' : ''}</p>
                    <p className="text-xs text-gray-500">{p.code} · {p.audience === 'individual' ? 'Individual' : p.audience === 'school' ? 'School' : 'Any'}{p.business_types?.length ? ` · ${p.business_types.map(businessTypeLabel).join(', ')}` : ''}</p>
                    <div className="ml-auto flex gap-3">
                      <button type="button" onClick={() => { setDraft(toDraft(p)); setError(''); setMsg(''); window.scrollTo({ top: 0, behavior: 'smooth' }) }} className="text-xs text-orange-400">Edit</button>
                      {!p.is_custom && <button type="button" onClick={() => setArchived(p, !p.archived_at)} className="text-xs text-gray-400">{p.archived_at ? 'Restore' : 'Archive'}</button>}
                    </div>
                  </div>
                  {p.is_custom ? (
                    <p className="text-xs text-gray-400 mt-1">Controls nothing: schools keep their own switches and agreed price.</p>
                  ) : (
                    <p className="text-xs text-gray-300 mt-1">
                      {formatPaise(p.base_price_paise)}/month · {p.base_students} students
                      {p.addon_size ? ` · +${p.addon_size} for ${formatPaise(p.addon_price_paise ?? 0)}` : ''}
                      {'partner_limit' in (p.limits || {}) ? ` · managers ${p.limits.partner_limit ?? 0}` : ''}
                      {'sensei_limit' in (p.limits || {}) ? ` · senseis ${p.limits.sensei_limit ?? 'unlimited'}` : ''}
                      {p.founder_price_paise != null ? ` · founding ${formatPaise(p.founder_price_paise)} (${used} used${p.founder_slots != null ? ` of ${p.founder_slots}` : ', spots not set'})` : ''}
                    </p>
                  )}
                  <p className="text-xs text-gray-500 mt-1">
                    {rows.length} school{rows.length === 1 ? '' : 's'}{custom ? ` · ${custom} Custom` : ''}
                    {rows.length > 0 && <>: {rows.slice(0, 6).map((r, i) => (
                      <span key={r.id}>{i ? ', ' : ''}<Link href={`/admin?company=${r.company_id}&tab=plan`} className="text-gray-300 hover:text-white">{companyById.get(r.company_id)?.name ?? '…'}</Link></span>
                    ))}{rows.length > 6 ? ` +${rows.length - 6} more` : ''}</>}
                  </p>
                </div>
              )
            })}
          </div>
        )}
      </div>
    </div>
  )
}
