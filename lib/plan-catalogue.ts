// CoachBoard plan catalogue (13 Dec, plans and tiers; supabase/migrations/20261213090000_plans_tiers.sql, v3 in
// 20261213150000_plans_v3.sql: one Solo and one Dojo plan, +25-student packs, sensei limit, per-school pack price).
// Pure helpers, no Supabase calls, so scripts/check-plan-catalogue.ts can run them.
//
// Rules:
//   * A plan is copied onto the companies columns by apply_company_plan; the app reads the company columns, never
//     plan_catalogue (P2). A plan's features / limits jsonb only names the switches it controls: a missing key
//     leaves the company's value alone.
//   * Student limit = base students + add-on packs × pack size (+ bonus students, always 0 from v3) (P5). For dojos
//     the PT limit follows the client limit.
//   * Monthly total (v3, P10) = agreed base (price_agreed_paise, else the founding / list price) + packs × pack price
//     (addon_price_agreed_paise, else the plan's). Apply plan always stores both, so editing a plan later never
//     changes what a school already pays.
//   * Custom = any controlled switch or limit that differs from the plan (P3). Bonus students and the agreed price
//     never make a school Custom. The Legacy plan (is_custom) controls nothing.
//   * Vertical-only switches (P4): grading only for martial arts; AI plans / diet / insights not for martial arts.
//   * Money is integer paise (formatPaise in lib/billing-plans.ts). We charge by students only (P12).
// Not the #122 `plans` table (lib/billing-plans.ts): that one stays as it is.

import { businessType, type BusinessType, isDojo } from './labels'
import { isCoachCompany, isSoloDojo } from './company-type'

export type CataloguePlan = {
  id: string
  code: string
  name: string
  audience: 'individual' | 'school' | 'any'
  business_types: string[] | null
  base_students: number
  base_price_paise: number
  currency: string
  addon_size: number | null
  addon_price_paise: number | null
  founder_price_paise: number | null
  founder_slots: number | null
  features: Record<string, boolean>
  limits: Record<string, number | null>
  is_custom: boolean
  sort_order: number
  archived_at: string | null
  created_at?: string
  updated_at?: string
}

export type CompanyPlan = {
  id: string
  company_id: string
  plan_id: string
  addon_packs: number
  bonus_students: number
  price_agreed_paise: number | null
  addon_price_agreed_paise?: number | null   // v3; absent before 20261213150000_plans_v3.sql
  is_founder: boolean
  starts_on: string
  ends_on: string | null
  note: string | null
  created_by?: string | null
  created_at?: string
}

export type PlanCompany = {
  company_type?: string | null
  business_type?: string | null
  [key: string]: unknown
}

export type SwitchGroup = 'students' | 'money' | 'grading' | 'training' | 'staff' | 'branches'
export const SWITCH_GROUPS: { key: SwitchGroup; label: string }[] = [
  { key: 'students', label: 'Students and attendance' },
  { key: 'money', label: 'Fees and money' },
  { key: 'grading', label: 'Grading' },
  { key: 'training', label: 'Training' },
  { key: 'staff', label: 'Staff' },
  { key: 'branches', label: 'Branches' },
]

export type PlanSwitch = {
  key: string
  label: string
  group: SwitchGroup
  kind: 'bool' | 'limit'
  onlyFor?: BusinessType[]   // shown / applied only for these business types
  hideFor?: BusinessType[]   // never shown / applied for these
  when?: (company: PlanCompany | null | undefined) => boolean   // other conditions (company type)
}

// Every companies column a plan can control (apply_company_plan writes exactly these, plus client_limit / pt_limit)
export const PLAN_SWITCHES: PlanSwitch[] = [
  { key: 'fees_enabled', label: 'Fees', group: 'money', kind: 'bool' },
  { key: 'collections_enabled', label: 'Collections (cash with staff)', group: 'money', kind: 'bool' },
  { key: 'membership_reports_enabled', label: 'Fees in monthly report', group: 'money', kind: 'bool' },
  { key: 'grading_enabled', label: 'Grading and certificates', group: 'grading', kind: 'bool', onlyFor: ['martial_arts'] },
  { key: 'client_module_enabled', label: 'Training module', group: 'training', kind: 'bool' },
  { key: 'ai_plans_enabled', label: 'AI plans', group: 'training', kind: 'bool', hideFor: ['martial_arts'] },
  { key: 'ai_diet_enabled', label: 'AI diet chart', group: 'training', kind: 'bool', hideFor: ['martial_arts'] },
  { key: 'ai_insights_enabled', label: 'AI insights', group: 'training', kind: 'bool', hideFor: ['martial_arts'] },
  { key: 'feedback_enabled', label: 'Session feedback', group: 'training', kind: 'bool' },
  { key: 'session_notes_enabled', label: 'Notes when logging', group: 'training', kind: 'bool' },
  { key: 'sensei_logins_enabled', label: 'Sensei logins (solo)', group: 'staff', kind: 'bool' },
  { key: 'staff_photos_enabled', label: 'Staff photos', group: 'staff', kind: 'bool' },
  { key: 'partner_limit', label: 'Managers', group: 'staff', kind: 'limit' },
  // v3: coach / sensei logins allowed (gyms, dojos, a solo dojo; not other individual coaches)
  { key: 'sensei_limit', label: 'Senseis', group: 'staff', kind: 'limit', when: c => !isCoachCompany(c) || isSoloDojo(c) },
  { key: 'owner_branches_enabled', label: 'Owner can add branches', group: 'branches', kind: 'bool' },
  { key: 'branch_limit', label: 'Branch limit', group: 'branches', kind: 'limit' },
]
const SWITCH_BY_KEY = new Map(PLAN_SWITCHES.map(s => [s.key, s]))

export const LIMIT_LABELS: Record<string, string> = { client_limit: 'Student limit', pt_limit: 'PT limit' }

export function switchLabel(key: string): string {
  return SWITCH_BY_KEY.get(key)?.label ?? LIMIT_LABELS[key] ?? key
}

export function switchApplies(sw: Pick<PlanSwitch, 'onlyFor' | 'hideFor' | 'when'>, company: PlanCompany | null | undefined): boolean {
  const bt = businessType(company?.business_type as string | null | undefined)
  if (sw.onlyFor && !sw.onlyFor.includes(bt)) return false
  if (sw.hideFor && sw.hideFor.includes(bt)) return false
  if (sw.when && !sw.when(company)) return false
  return true
}

/** Plans Super Admin may pick for a company: not archived, right audience (individual coach / school) and business type. */
export function plansFor(plans: CataloguePlan[], company: PlanCompany | null | undefined): CataloguePlan[] {
  const individual = isCoachCompany(company)
  const bt = businessType(company?.business_type as string | null | undefined)
  return plans
    .filter(p => !p.archived_at)
    .filter(p => p.audience === 'any' || (individual ? p.audience === 'individual' : p.audience === 'school'))
    .filter(p => !p.business_types || p.business_types.length === 0 || p.business_types.includes(bt))
    .sort((a, b) => a.sort_order - b.sort_order)
}

export function studentLimit(plan: Pick<CataloguePlan, 'base_students' | 'addon_size'>, packs: number, bonus: number): number {
  return plan.base_students + Math.max(0, packs) * (plan.addon_size ?? 0) + Math.max(0, bonus)
}

/** Prefilled monthly price: the founding price (when founding and the plan has one) or base, plus packs × pack price. */
export function suggestedPricePaise(
  plan: Pick<CataloguePlan, 'base_price_paise' | 'addon_price_paise' | 'founder_price_paise'>,
  packs: number, founder: boolean): number {
  const base = founder && plan.founder_price_paise != null ? plan.founder_price_paise : plan.base_price_paise
  return base + Math.max(0, packs) * (plan.addon_price_paise ?? 0)
}

/** What the company pays a month on this row: the agreed price, else the plan's suggested price. */
export function monthlyPricePaise(plan: CataloguePlan | null | undefined, row: CompanyPlan | null | undefined): number | null {
  if (!row) return null
  // Legacy / custom (no packs): the agreed price is the whole price
  if (!plan || plan.is_custom) return row.price_agreed_paise ?? null
  const base = row.price_agreed_paise ?? basePricePaise(plan, row.is_founder)
  return base + Math.max(0, row.addon_packs) * packPricePaise(plan, row)
}

/** v3 base price before packs: the founding price (when founding and the plan has one), else the list price. */
export function basePricePaise(plan: Pick<CataloguePlan, 'base_price_paise' | 'founder_price_paise'>, founder: boolean): number {
  return founder && plan.founder_price_paise != null ? plan.founder_price_paise : plan.base_price_paise
}

/** v3 price per pack: the school's agreed pack price, else the plan's (0 when the plan has none). */
export function packPricePaise(plan: Pick<CataloguePlan, 'addon_price_paise'>, row?: Pick<CompanyPlan, 'addon_price_agreed_paise'> | null): number {
  return row?.addon_price_agreed_paise ?? plan.addon_price_paise ?? 0
}

export type PlanValue = boolean | number | null

/** The company column values a plan sets for this company (vertical-only switches left out when they don't apply). */
export function planValues(plan: CataloguePlan, company: PlanCompany | null | undefined, packs: number, bonus: number): Record<string, PlanValue> {
  if (plan.is_custom) return {}
  const out: Record<string, PlanValue> = {}
  for (const [key, value] of Object.entries(plan.features ?? {})) {
    const sw = SWITCH_BY_KEY.get(key)
    if (!sw || sw.kind !== 'bool' || !switchApplies(sw, company)) continue
    out[key] = !!value
  }
  for (const [key, value] of Object.entries(plan.limits ?? {})) {
    const sw = SWITCH_BY_KEY.get(key)
    if (!sw || sw.kind !== 'limit' || !switchApplies(sw, company)) continue
    out[key] = value == null ? (key === 'partner_limit' ? 0 : null) : Number(value)
  }
  const limit = studentLimit(plan, packs, bonus)
  out.client_limit = limit
  if (isDojo(company?.business_type as string | null | undefined)) out.pt_limit = limit
  return out
}

export type PlanChange = { key: string; label: string; from: PlanValue; to: PlanValue }

function current(company: PlanCompany | null | undefined, key: string): PlanValue {
  const v = company?.[key]
  if (v === undefined || v === null) return null
  if (typeof v === 'boolean' || typeof v === 'number') return v
  return null
}
function same(a: PlanValue, b: PlanValue, key: string): boolean {
  const kind = SWITCH_BY_KEY.get(key)?.kind
  if (kind === 'bool') return !!a === !!b
  return (a ?? null) === (b ?? null)
}

/** Old → new for every value the plan would change (the confirm sheet). Columns the company row lacks are skipped. */
export function planChanges(company: PlanCompany | null | undefined, values: Record<string, PlanValue>): PlanChange[] {
  const out: PlanChange[] = []
  for (const [key, to] of Object.entries(values)) {
    if (!company || !(key in company)) continue
    const from = current(company, key)
    if (!same(from, to, key)) out.push({ key, label: switchLabel(key), from, to })
  }
  return out
}

/** Only the keys the company row has (so a column missing before the SQL is never sent). */
export function applyPatch(company: PlanCompany | null | undefined, values: Record<string, PlanValue>): Record<string, PlanValue> {
  const out: Record<string, PlanValue> = {}
  for (const [k, v] of Object.entries(values)) if (company && k in company) out[k] = v
  return out
}

export function valueText(key: string, v: PlanValue): string {
  const kind = SWITCH_BY_KEY.get(key)?.kind
  if (kind === 'bool') return v ? 'on' : 'off'
  if (v === null || v === undefined) return 'no limit'
  return String(v)
}

/** "Managers: 3 (plan: 2)". */
export function diffText(c: PlanChange): string {
  return `${c.label}: ${valueText(c.key, c.from)} (plan: ${valueText(c.key, c.to)})`
}

/** Where the company differs from its open plan row. Empty = on plan. Legacy = never listed (it controls nothing). */
export function customDiffs(company: PlanCompany | null | undefined, plan: CataloguePlan | null | undefined, row: CompanyPlan | null | undefined): PlanChange[] {
  if (!plan || !row || plan.is_custom) return []
  // from = the company's value, to = the plan's value
  return planChanges(company, planValues(plan, company, row.addon_packs, row.bonus_students))
}

/** Founding spots taken on a plan (open founding rows), optionally not counting one company. */
export function founderSpotsUsed(openRows: Pick<CompanyPlan, 'plan_id' | 'is_founder' | 'ends_on' | 'company_id'>[], planId: string, exceptCompany?: string): number {
  return openRows.filter(r => r.plan_id === planId && r.is_founder && r.ends_on == null && r.company_id !== exceptCompany).length
}
export function founderSpotsLeft(plan: Pick<CataloguePlan, 'id' | 'founder_slots'>, openRows: Pick<CompanyPlan, 'plan_id' | 'is_founder' | 'ends_on' | 'company_id'>[], exceptCompany?: string): number | null {
  if (plan.founder_slots == null) return null
  return Math.max(0, plan.founder_slots - founderSpotsUsed(openRows, plan.id, exceptCompany))
}

/** Bonus students carried to another slab: in proportion to the base (DSSKA: 20 on S → 40 on M), editable after. */
export function carryBonus(from: Pick<CataloguePlan, 'base_students'> | null | undefined, to: Pick<CataloguePlan, 'base_students'>, bonus: number): number {
  if (!bonus || bonus <= 0) return 0
  if (!from || from.base_students <= 0) return bonus
  return Math.round(bonus * to.base_students / from.base_students)
}

/** Next bigger slab for the same audience / business types (by sort order), or null. */
export function nextSlab(plans: CataloguePlan[], plan: CataloguePlan, company: PlanCompany | null | undefined): CataloguePlan | null {
  return plansFor(plans, company).find(p => !p.is_custom && p.sort_order > plan.sort_order && p.audience === plan.audience && p.base_students > plan.base_students) ?? null
}

export type GrowOption = { kind: 'pack' | 'slab'; text: string; pricePaise: number; plan: CataloguePlan }

/** Near the limit (within 5 places), v3: "Add a pack: +25 for ₹300" (pricePaise = the pack's price per month; the
 *  school's agreed pack price if it has one). No slabs since v3. Null when not near or the plan has no packs.
 *  (plans / company are kept in the signature for callers of the v2 version.) */
export function growSuggestion(_plans: CataloguePlan[], plan: CataloguePlan | null | undefined, row: CompanyPlan | null | undefined,
  _company: PlanCompany | null | undefined, billable: number, limit: number | null | undefined): GrowOption[] | null {
  if (!plan || !row || plan.is_custom || limit == null || billable < limit - 5) return null
  if (!plan.addon_size) return null
  return [{ kind: 'pack', text: `Add a pack: +${plan.addon_size}`, pricePaise: packPricePaise(plan, row), plan }]
}

/** List chip: "Solo Pro · founder", "Custom" (differs from plan), "Legacy / custom", "No plan". */
export function planChip(plan: CataloguePlan | null | undefined, row: CompanyPlan | null | undefined, diffs: number): { text: string; tone: 'plan' | 'custom' | 'none' } {
  if (!plan || !row) return { text: 'No plan', tone: 'none' }
  if (plan.is_custom) return { text: plan.name, tone: 'custom' }
  const name = `${plan.name}${row.is_founder ? ' · founding' : ''}`
  if (diffs > 0) return { text: `${name} · Custom`, tone: 'custom' }
  return { text: name, tone: 'plan' }
}

/** Plan editor: features jsonb from on / off / not controlled per switch. */
export type Control = 'on' | 'off' | 'skip'
export function featuresFromControls(controls: Record<string, Control>): Record<string, boolean> {
  const out: Record<string, boolean> = {}
  for (const sw of PLAN_SWITCHES) {
    if (sw.kind !== 'bool') continue
    const c = controls[sw.key]
    if (c === 'on') out[sw.key] = true
    if (c === 'off') out[sw.key] = false
  }
  return out
}

/** Plan code from a name: "School XL" → "school_xl". */
export function codeFromName(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 40)
}
export function planCodeProblem(code: string): string | null {
  if (!/^[a-z0-9_]{2,40}$/.test(code)) return 'Code: 2–40 letters, numbers or _ (e.g. school_xl).'
  return null
}
