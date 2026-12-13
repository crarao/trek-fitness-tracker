'use client'

// Super Admin → Companies → Edit → Overview and Plan tabs (13 Dec, plans and tiers;
// supabase/migrations/20261213090000_plans_tiers.sql, rules in lib/plan-catalogue.ts).
// Overview: plan, price, students / limit, managers, Custom differences + Reset to plan, "add a pack / next slab".
// Plan: pick a plan (only ones for this company's type and business type), packs, agreed base price and agreed pack
// price (v3, P10: prefilled from the plan / founding price, always stored so a later plan edit never changes what the
// school pays), founding tick, start date, note → Apply plan shows every switch / limit change first (like Copy setup
// from) and then calls rpc('apply_company_plan') (one call: closes the open row, opens a new one, copies the switches).
// Monthly total = base + packs × pack price. Bonus students (v2) are no longer offered (always 0).
// Plan history below. Nothing is deleted. Owners never see any of this (P8).

import { useEffect, useMemo, useState } from 'react'
import { supabase } from '@/lib/supabase'
import {
  type CataloguePlan, type CompanyPlan, type PlanValue, type PlanCompany, plansFor, studentLimit, basePricePaise,
  monthlyPricePaise, planValues, planChanges, applyPatch, customDiffs, diffText, founderSpotsLeft,
  growSuggestion, planChip, valueText } from '@/lib/plan-catalogue'
import { formatPaise, rupeesToPaise, istToday } from '@/lib/billing-plans'

// '*' so addon_price_agreed_paise (v3, 20261213150000_plans_v3.sql) is read once it exists, without breaking before
export const COMPANY_PLAN_COLUMNS = '*'
// The v3 SQL has run when the rows carry the pack price column (the backfill gives every company a row)
const hasV3 = (rows: CompanyPlan[]) => rows.some(r => 'addon_price_agreed_paise' in r)

const INPUT = 'w-full bg-gray-800 text-white rounded-xl px-4 py-2.5 outline-none focus:ring-2 focus:ring-orange-500 border border-gray-700 text-sm'
const LABEL = 'text-xs text-gray-500 mb-1.5 block uppercase tracking-wider'

type Common = {
  company: PlanCompany & { id: string; name: string; client_limit?: number | null; partner_limit?: number | null; sensei_limit?: number | null }
  catalogue: CataloguePlan[] | null       // null = the SQL hasn't run yet
  openRows: CompanyPlan[]                 // every company's open row (founding spots, chips)
  onApplied: (patch: Record<string, PlanValue>, row: CompanyPlan | null) => void
  onToast: (text: string, kind?: 'success' | 'error') => void
}

const paiseText = (p: number | null | undefined) => (p == null ? '—' : formatPaise(p))
const paiseInput = (p: number | null | undefined) => (p == null ? '' : String(p / 100))

export function NotSetUp() {
  return <p className="text-sm text-gray-500" data-testid="plans-not-set-up">Plans aren&apos;t set up yet: run supabase/migrations/20261213090000_plans_tiers.sql and 20261213150000_plans_v3.sql first.</p>
}

/** Overview tab: where the company stands against its plan. */
export function PlanOverview({ company, catalogue, openRows, onApplied, onToast, used, managersUsed, senseisUsed, renewal, onOpenPlan }: Common & {
  used: number | null; managersUsed: number; senseisUsed?: number | null; renewal: string | null; onOpenPlan: () => void
}) {
  const [resetting, setResetting] = useState(false)
  if (!catalogue) return <NotSetUp />
  const row = openRows.find(r => r.company_id === company.id) ?? null
  const plan = row ? catalogue.find(p => p.id === row.plan_id) ?? null : null
  const diffs = customDiffs(company, plan, row)
  const chip = planChip(plan, row, diffs.length)
  const price = monthlyPricePaise(plan, row)
  const limit = company.client_limit ?? null
  const grow = used != null ? growSuggestion(catalogue, plan, row, company, used, limit) : null

  const reset = async () => {
    if (!plan || !row) return
    const patch = applyPatch(company, planValues(plan, company, row.addon_packs, row.bonus_students))
    const changed = Object.fromEntries(diffs.map(d => [d.key, patch[d.key]]))
    setResetting(true)
    const { data, error } = await supabase.from('companies').update(changed).eq('id', company.id).select('id')
    setResetting(false)
    if (error || !data?.length) { onToast('Could not reset: ' + (error?.message ?? 'not allowed'), 'error'); return }
    onApplied(changed, row)
    onToast(`${company.name} is back on ${plan.name} ✓`)
  }

  const line = (k: string, v: React.ReactNode, testId?: string) => (
    <div className="flex justify-between gap-3 text-sm py-1" data-testid={testId}>
      <span className="text-gray-400">{k}</span><span className="text-white text-right">{v}</span>
    </div>
  )
  return (
    <div className="space-y-3" data-testid="plan-overview">
      <div className="bg-gray-800/50 border border-gray-800 rounded-xl px-4 py-3">
        {line('Plan', <span className={chip.tone === 'custom' ? 'text-amber-300' : chip.tone === 'none' ? 'text-gray-500' : 'text-white'} data-testid="overview-plan">{chip.text}</span>)}
        {line('Monthly total', price == null ? '—' : <>{formatPaise(price)}{plan && row && !plan.is_custom && row.addon_packs > 0
          ? <span className="text-gray-500"> ({row.addon_packs} pack{row.addon_packs === 1 ? '' : 's'})</span> : null}</>, 'overview-price')}
        {line('Students', <>{used ?? '…'} / {limit ?? '—'}{row && row.bonus_students > 0 ? <span className="text-gray-500"> (incl. {row.bonus_students} founding)</span> : null}</>, 'overview-students')}
        {line('Managers', <>{managersUsed} / {company.partner_limit ?? 2}</>)}
        {'sensei_limit' in company && senseisUsed != null && line('Senseis', <>{senseisUsed} / {company.sensei_limit ?? 'no limit'}</>, 'overview-senseis')}
        {renewal && line('Trial / renewal', renewal)}
        {row && line('On this plan since', row.starts_on)}
      </div>
      {diffs.length > 0 && (
        <div className="bg-amber-950/30 border border-amber-900 rounded-xl px-4 py-3 space-y-2" data-testid="custom-diffs">
          <p className="text-xs text-amber-300 uppercase tracking-wider">Custom: differs from {plan?.name}</p>
          <ul className="text-xs text-gray-300 space-y-0.5">{diffs.map(d => <li key={d.key} data-testid="custom-diff">{diffText(d)}</li>)}</ul>
          <button type="button" onClick={reset} disabled={resetting} data-testid="reset-to-plan"
            className="text-xs bg-amber-600 hover:bg-amber-500 text-white font-semibold px-3 py-1.5 rounded-lg disabled:opacity-50">
            {resetting ? 'Resetting…' : 'Reset to plan'}
          </button>
        </div>
      )}
      {grow && (
        <div className="bg-sky-950/30 border border-sky-900 rounded-xl px-4 py-3 text-xs text-sky-200" data-testid="grow-suggestion">
          Near the limit. {grow.map(g => <span key={g.kind}>{g.text} for {formatPaise(g.pricePaise)}/month</span>)}.
          <button type="button" onClick={onOpenPlan} className="ml-2 text-orange-300 hover:text-orange-200">Plan →</button>
        </div>
      )}
      {!row && <p className="text-xs text-gray-500">No plan row yet. Pick one on the Plan tab.</p>}
    </div>
  )
}

/** Plan tab: pick, preview the changes, apply; history underneath. */
export function PlanBilling({ company, catalogue, openRows, onApplied, onToast }: Common) {
  const row = openRows.find(r => r.company_id === company.id) ?? null
  const choices = useMemo(() => (catalogue ? plansFor(catalogue, company) : []), [catalogue, company])
  // Starts from the open row (same plan, packs, bonus, founder, price). The parent remounts this panel with
  // key = company id + open row id, so a new row (after Apply) starts fresh.
  const [history, setHistory] = useState<CompanyPlan[] | null>(null)
  const [planId, setPlanId] = useState(() => (row?.plan_id && choices.some(p => p.id === row.plan_id) ? row.plan_id : ''))
  const [packs, setPacks] = useState(row?.addon_packs ?? 0)
  const [founder, setFounder] = useState(!!row?.is_founder)
  // Agreed base price and pack price (v3): the open row's when it has them, else prefilled from the plan
  const [price, setPrice] = useState(paiseInput(row?.price_agreed_paise))
  const [priceTouched, setPriceTouched] = useState(row?.price_agreed_paise != null)
  const [packPrice, setPackPrice] = useState(paiseInput(row?.addon_price_agreed_paise))
  const [packTouched, setPackTouched] = useState(row?.addon_price_agreed_paise != null)
  const [startsOn, setStartsOn] = useState(istToday())
  const [note, setNote] = useState('')
  const [confirm, setConfirm] = useState(false)
  const [saving, setSaving] = useState(false)

  const loadHistory = () => supabase.from('company_plans').select(COMPANY_PLAN_COLUMNS).eq('company_id', company.id)
    .order('created_at', { ascending: false })
    .then(({ data, error }) => setHistory(error ? [] : (data || []) as CompanyPlan[]))
  useEffect(() => { void loadHistory() }, [company.id]) // eslint-disable-line react-hooks/exhaustive-deps

  if (!catalogue) return <NotSetUp />
  const plan = catalogue.find(p => p.id === planId) ?? null
  const v3 = hasV3(openRows)
  // v2 rows may still carry bonus students: kept when the same plan is re-applied, never offered for new ones
  const bonusN = plan && row?.plan_id === plan.id ? row.bonus_students : 0
  const hasPacks = !!plan && !plan.is_custom && !!plan.addon_size
  const suggested = plan && !plan.is_custom ? basePricePaise(plan, founder) : null
  const pricePaise = priceTouched ? (price.trim() === '' && plan?.is_custom ? null : rupeesToPaise(price)) : suggested
  const suggestedPack = hasPacks ? plan!.addon_price_paise ?? 0 : null
  const packPaise = !hasPacks ? null : packTouched ? rupeesToPaise(packPrice) : suggestedPack
  const totalPaise = pricePaise == null ? null : hasPacks ? (packPaise == null ? null : pricePaise + packs * packPaise) : pricePaise
  const priceValid = plan?.is_custom ? (!priceTouched || price.trim() === '' || pricePaise != null) : totalPaise != null
  const spotsLeft = plan ? founderSpotsLeft(plan, openRows, company.id) : null
  const founderBlocked = !founder && spotsLeft === 0
  const values = plan ? planValues(plan, company, packs, bonusN) : {}
  const changes = planChanges(company, values)
  const limit = plan && !plan.is_custom ? studentLimit(plan, packs, bonusN) : null

  const pick = (id: string) => {
    const next = catalogue.find(p => p.id === id) ?? null
    setPlanId(id)
    setConfirm(false)
    if (!next) return
    // The open plan again: its packs, founding and agreed prices; another plan: from the plan, founding tick kept
    const sameAsOpen = row?.plan_id === id
    setPacks(sameAsOpen ? row!.addon_packs : 0)
    setFounder(sameAsOpen ? row!.is_founder : !!row?.is_founder && (next.founder_slots == null || (founderSpotsLeft(next, openRows, company.id) ?? 1) > 0))
    setPriceTouched(sameAsOpen && row!.price_agreed_paise != null)
    setPrice(sameAsOpen ? paiseInput(row!.price_agreed_paise) : '')
    setPackTouched(sameAsOpen && row!.addon_price_agreed_paise != null)
    setPackPrice(sameAsOpen ? paiseInput(row!.addon_price_agreed_paise) : '')
  }

  const apply = async () => {
    if (!plan) return
    if (!priceValid) { onToast('Agreed prices: numbers in rupees, e.g. 2750 and 250', 'error'); return }
    setSaving(true)
    const patch = applyPatch(company, values)
    // v3 (20261213150000): base and pack price stored separately; before it, the v2 function with the total
    const { data, error } = await supabase.rpc('apply_company_plan', v3 ? {
      p_company: company.id, p_plan: plan.id, p_addon_packs: packs, p_bonus: bonusN,
      p_price_paise: pricePaise, p_is_founder: founder,
      p_starts_on: startsOn || istToday(), p_note: note, p_set: patch, p_addon_price_paise: packPaise,
    } : {
      p_company: company.id, p_plan: plan.id, p_addon_packs: packs, p_bonus: bonusN,
      p_price_paise: totalPaise, p_is_founder: founder,
      p_starts_on: startsOn || istToday(), p_note: note, p_set: patch,
    })
    setSaving(false)
    const res = data as { ok?: boolean; error?: string; id?: string } | null
    if (error || !res?.ok) { onToast('Could not apply: ' + (error?.message ?? res?.error ?? 'unknown error'), 'error'); return }
    setConfirm(false)
    const { data: newRow } = await supabase.from('company_plans').select(COMPANY_PLAN_COLUMNS).eq('id', res.id!).maybeSingle()
    onApplied(patch, (newRow as CompanyPlan | null) ?? null)
    void loadHistory()
    onToast(`${company.name}: ${plan.name} applied ✓`)
  }

  return (
    <div className="space-y-4" data-testid="plan-billing">
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div className="sm:col-span-2">
          <label className={LABEL} htmlFor="plan-pick">Plan</label>
          <select id="plan-pick" value={planId} onChange={e => pick(e.target.value)} className={INPUT} data-testid="plan-pick">
            <option value="">Pick a plan…</option>
            {choices.map(p => {
              const left = founderSpotsLeft(p, openRows, company.id)
              return <option key={p.id} value={p.id}>{p.name}{p.is_custom ? '' : ` · ${p.base_students} students · ${formatPaise(p.base_price_paise)}`}{left != null ? ` · founding ${left} of ${p.founder_slots} left` : ''}</option>
            })}
          </select>
          {choices.length <= 1 && <p className="text-xs text-gray-500 mt-1">No plans for this company type and business type yet (Plans → Add).</p>}
        </div>
        {plan && !plan.is_custom && plan.addon_size && (
          <div>
            <label className={LABEL}>Add-on packs <span className="normal-case text-gray-600">+{plan.addon_size} students, {paiseText(plan.addon_price_paise)} each</span></label>
            <div className="flex items-center gap-2">
              <button type="button" onClick={() => { setPacks(Math.max(0, packs - 1)); setConfirm(false) }} className="w-10 h-10 rounded-lg border border-gray-700 text-white" aria-label="One pack less">−</button>
              <span className="w-10 text-center text-white" data-testid="plan-packs">{packs}</span>
              <button type="button" onClick={() => { setPacks(packs + 1); setConfirm(false) }} className="w-10 h-10 rounded-lg border border-gray-700 text-white" aria-label="One pack more">+</button>
            </div>
          </div>
        )}
        {hasPacks && (
          <div>
            <label className={LABEL} htmlFor="plan-pack-price">Agreed price per pack (₹)</label>
            <input id="plan-pack-price" type="text" inputMode="decimal" data-testid="plan-pack-price"
              value={packTouched ? packPrice : paiseInput(suggestedPack)}
              onChange={e => { setPackPrice(e.target.value); setPackTouched(true); setConfirm(false) }} className={INPUT} />
            {suggestedPack != null && packTouched && rupeesToPaise(packPrice) !== suggestedPack && (
              <button type="button" onClick={() => { setPackTouched(false); setPackPrice('') }} className="text-xs text-orange-300 mt-1">Use {formatPaise(suggestedPack)}</button>
            )}
          </div>
        )}
        {plan && (
          <div>
            <label className={LABEL} htmlFor="plan-price">{plan.is_custom ? 'Agreed price / month (₹)' : 'Agreed base price / month (₹)'}</label>
            <input id="plan-price" type="text" inputMode="decimal" data-testid="plan-price"
              value={priceTouched ? price : paiseInput(suggested)} placeholder={plan.is_custom ? 'As agreed' : ''}
              onChange={e => { setPrice(e.target.value); setPriceTouched(true); setConfirm(false) }} className={INPUT} />
            {suggested != null && priceTouched && rupeesToPaise(price) !== suggested && (
              <button type="button" onClick={() => { setPriceTouched(false); setPrice('') }} className="text-xs text-orange-300 mt-1">Use {formatPaise(suggested)}</button>
            )}
          </div>
        )}
        {plan && !plan.is_custom && (
          <label className={`flex items-start gap-2.5 text-sm ${founderBlocked ? 'opacity-50' : ''}`}>
            <input type="checkbox" checked={founder} disabled={founderBlocked} data-testid="plan-founder"
              onChange={e => { setFounder(e.target.checked); setConfirm(false) }} className="mt-0.5 w-5 h-5 accent-orange-500" />
            <span>
              <span className="block text-white">Founding</span>
              <span className="block text-xs text-gray-500">
                {plan.founder_price_paise != null
                  ? `${formatPaise(plan.founder_price_paise)} while on this plan${spotsLeft != null ? ` · ${spotsLeft} of ${plan.founder_slots} spots left` : ' · number of spots not set yet'}`
                  : 'No founding price on this plan'}
              </span>
            </span>
          </label>
        )}
        {plan && (
          <div>
            <label className={LABEL} htmlFor="plan-start">Starts on</label>
            <input id="plan-start" type="date" value={startsOn} onChange={e => setStartsOn(e.target.value)} className={INPUT} />
          </div>
        )}
        {plan && (
          <div className="sm:col-span-2">
            <label className={LABEL} htmlFor="plan-note">Note</label>
            <input id="plan-note" type="text" maxLength={300} value={note} onChange={e => setNote(e.target.value)} className={INPUT}
              placeholder="e.g. Founding dojo: ₹2,750 for 100, +25 for ₹250" />
          </div>
        )}
      </div>

      {plan && (
        <div className="bg-gray-800/50 border border-gray-800 rounded-xl px-4 py-3 space-y-2" data-testid="plan-preview">
          <p className="text-sm text-white">
            {plan.name}{limit != null ? <> · <span data-testid="plan-limit">{limit}</span> students</> : ''} · {!priceValid ? 'price not valid'
              : totalPaise == null ? 'price as agreed' : <><span data-testid="plan-total">{formatPaise(totalPaise)}</span>/month{hasPacks && packs > 0 && pricePaise != null && packPaise != null
                ? <span className="text-gray-500"> ({formatPaise(pricePaise)} + {packs} × {formatPaise(packPaise)})</span> : null}</>}
          </p>
          {!confirm ? (
            <button type="button" onClick={() => setConfirm(true)} disabled={!priceValid} data-testid="plan-apply"
              className="text-sm bg-orange-500 hover:bg-orange-600 text-white font-semibold px-4 py-2 rounded-xl disabled:opacity-40">Apply plan…</button>
          ) : (
            <div className="space-y-2" data-testid="plan-confirm">
              {changes.length === 0 ? (
                <p className="text-xs text-gray-400">No switch or limit changes. A new plan row is saved (history kept).</p>
              ) : (
                <>
                  <p className="text-xs text-gray-400">{changes.length} change{changes.length === 1 ? '' : 's'} on {company.name}:</p>
                  <ul className="text-xs space-y-0.5">
                    {changes.map(c => (
                      <li key={c.key} className="flex justify-between gap-3" data-testid="plan-change">
                        <span className="text-gray-300">{c.label}</span>
                        <span className="shrink-0"><span className="text-gray-500">{valueText(c.key, c.from)}</span> <span className="text-gray-600">→</span> <span className={c.to === false ? 'text-amber-300' : 'text-white'}>{valueText(c.key, c.to)}</span></span>
                      </li>
                    ))}
                  </ul>
                  {changes.some(c => c.to === false) && <p className="text-xs text-amber-300">Check the features turned off: the school loses them (data is kept).</p>}
                </>
              )}
              <div className="flex gap-2">
                <button type="button" onClick={apply} disabled={saving} data-testid="plan-apply-go"
                  className="text-sm bg-orange-500 hover:bg-orange-600 text-white font-semibold px-4 py-2 rounded-xl disabled:opacity-40">{saving ? 'Applying…' : 'Apply'}</button>
                <button type="button" onClick={() => setConfirm(false)} className="text-sm text-gray-400 px-3">Cancel</button>
              </div>
            </div>
          )}
        </div>
      )}

      <div>
        <p className={LABEL}>Plan history</p>
        {history === null ? <p className="text-xs text-gray-500">Loading…</p> : history.length === 0 ? <p className="text-xs text-gray-500">None yet.</p> : (
          <ul className="divide-y divide-gray-800 text-xs" data-testid="plan-history">
            {history.map(h => {
              const p = catalogue.find(x => x.id === h.plan_id)
              return (
                <li key={h.id} className="py-2">
                  <span className="text-white">{p?.name ?? 'Unknown plan'}{h.is_founder ? ' · founding' : ''}</span>
                  <span className="text-gray-500"> · {h.starts_on} → {h.ends_on ?? 'now'} · {paiseText(monthlyPricePaise(p, h))}/month
                    {h.addon_packs ? ` · ${h.addon_packs} pack${h.addon_packs === 1 ? '' : 's'}` : ''}{h.bonus_students ? ` · +${h.bonus_students} bonus` : ''}</span>
                  {h.note && <span className="block text-gray-500">{h.note}</span>}
                </li>
              )
            })}
          </ul>
        )}
      </div>
    </div>
  )
}
