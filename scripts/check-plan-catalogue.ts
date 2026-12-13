// Checks the plan catalogue rules (lib/plan-catalogue.ts) and the feature switches (lib/features.ts).
// Exits with 1 on a failed check.
//   npx tsc scripts/check-plan-catalogue.ts --outDir /tmp/cpc --module commonjs --target es2020 --skipLibCheck && node /tmp/cpc/scripts/check-plan-catalogue.js

import {
  plansFor, studentLimit, suggestedPricePaise, planValues, planChanges, customDiffs, diffText, founderSpotsLeft,
  carryBonus, growSuggestion, planChip, applyPatch, monthlyPricePaise, type CataloguePlan, type CompanyPlan } from '../lib/plan-catalogue'
import { feesOn, collectionsOn } from '../lib/features'

let failed = 0
const eq = (label: string, got: unknown, want: unknown) => {
  const ok = JSON.stringify(got) === JSON.stringify(want)
  if (!ok) failed++
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${label}${ok ? '' : `\n     got  ${JSON.stringify(got)}\n     want ${JSON.stringify(want)}`}`)
}

const base = { currency: 'INR', archived_at: null, is_custom: false }
const soloFeat = { collections_enabled: false, membership_reports_enabled: false, sensei_logins_enabled: false, owner_branches_enabled: true }
const schoolFeat = { fees_enabled: true, collections_enabled: true, grading_enabled: true, membership_reports_enabled: true, owner_branches_enabled: true, client_module_enabled: true }
const plans: CataloguePlan[] = [
  { ...base, id: 'sb', code: 'solo_basic', name: 'Solo Basic', audience: 'individual', business_types: null, base_students: 50, base_price_paise: 49900,
    addon_size: 25, addon_price_paise: 25000, founder_price_paise: null, founder_slots: null,
    features: { ...soloFeat, fees_enabled: false, grading_enabled: false }, limits: { partner_limit: 0, branch_limit: null }, sort_order: 10 },
  { ...base, id: 'sp', code: 'solo_pro', name: 'Solo Pro', audience: 'individual', business_types: null, base_students: 50, base_price_paise: 129900,
    addon_size: 25, addon_price_paise: 35000, founder_price_paise: 89900, founder_slots: 10,
    features: { ...soloFeat, fees_enabled: true, grading_enabled: true, membership_reports_enabled: true }, limits: { partner_limit: 0, branch_limit: null }, sort_order: 20 },
  { ...base, id: 'ss', code: 'school_s', name: 'School S', audience: 'school', business_types: ['martial_arts'], base_students: 60, base_price_paise: 300000,
    addon_size: 25, addon_price_paise: 50000, founder_price_paise: null, founder_slots: null, features: schoolFeat, limits: { partner_limit: 2, branch_limit: null }, sort_order: 30 },
  { ...base, id: 'sm', code: 'school_m', name: 'School M', audience: 'school', business_types: ['martial_arts'], base_students: 120, base_price_paise: 399900,
    addon_size: 25, addon_price_paise: 50000, founder_price_paise: null, founder_slots: null, features: schoolFeat, limits: { partner_limit: 3, branch_limit: null }, sort_order: 40 },
  { ...base, id: 'sl', code: 'school_l', name: 'School L', audience: 'school', business_types: ['martial_arts'], base_students: 200, base_price_paise: 499900,
    addon_size: 25, addon_price_paise: 50000, founder_price_paise: null, founder_slots: null, features: schoolFeat, limits: { partner_limit: 5, branch_limit: null }, sort_order: 50 },
  { ...base, id: 'lg', code: 'legacy', name: 'Legacy / custom', audience: 'any', business_types: null, base_students: 0, base_price_paise: 0,
    addon_size: null, addon_price_paise: null, founder_price_paise: null, founder_slots: null, features: {}, limits: {}, is_custom: true, sort_order: 90 },
]
const [soloBasic, soloPro, schoolS, schoolM, schoolL, legacy] = plans
const row = (over: Partial<CompanyPlan>): CompanyPlan => ({ id: 'r', company_id: 'c', plan_id: 'ss', addon_packs: 0, bonus_students: 0,
  price_agreed_paise: null, is_founder: false, starts_on: '2026-12-13', ends_on: null, note: null, ...over })

const soloDojo = { company_type: 'coach', business_type: 'martial_arts', fees_enabled: true, collections_enabled: false, grading_enabled: true,
  membership_reports_enabled: true, sensei_logins_enabled: false, owner_branches_enabled: true, partner_limit: 0, branch_limit: null,
  client_limit: 50, pt_limit: 50, client_module_enabled: true }
const dojo = { company_type: 'gym', business_type: 'martial_arts', fees_enabled: true, collections_enabled: false, grading_enabled: true,
  membership_reports_enabled: false, owner_branches_enabled: false, partner_limit: 2, branch_limit: null, client_limit: 100, pt_limit: 100,
  client_module_enabled: true, staff_photos_enabled: true }
const gym = { company_type: 'gym', business_type: 'gym', client_limit: 100, partner_limit: 2 }
const yogaSolo = { company_type: 'coach', business_type: 'yoga', grading_enabled: false, client_limit: 30, pt_limit: null, partner_limit: 0 }

// Picker
eq('solo dojo sees Solo plans + Legacy', plansFor(plans, soloDojo).map(p => p.code), ['solo_basic', 'solo_pro', 'legacy'])
eq('dojo sees School plans + Legacy', plansFor(plans, dojo).map(p => p.code), ['school_s', 'school_m', 'school_l', 'legacy'])
eq('gym sees no martial-arts-only plans', plansFor(plans, gym).map(p => p.code), ['legacy'])
eq('archived plan hidden', plansFor([{ ...soloPro, archived_at: '2026-12-13' }], soloDojo).length, 0)

// Limits and prices
eq('Solo Pro + 2 packs = 100', studentLimit(soloPro, 2, 0), 100)
eq('School S + bonus 20 = 80', studentLimit(schoolS, 0, 20), 80)
eq('School S + 1 pack + bonus 20 = 105', studentLimit(schoolS, 1, 20), 105)
eq('School M + bonus 40 = 160', studentLimit(schoolM, 0, 40), 160)
eq('Solo Pro founding = ₹899', suggestedPricePaise(soloPro, 0, true), 89900)
eq('Solo Pro founding + 2 packs = ₹1,599', suggestedPricePaise(soloPro, 2, true), 159900)
eq('School S founding (no founding price) + 1 pack = ₹3,500', suggestedPricePaise(schoolS, 1, true), 350000)
eq('agreed price wins', monthlyPricePaise(schoolS, row({ price_agreed_paise: 275000 })), 275000)
eq('no agreed price = plan price', monthlyPricePaise(schoolM, row({ plan_id: 'sm' })), 399900)
eq('legacy without agreed price = unknown', monthlyPricePaise(legacy, row({ plan_id: 'lg' })), null)

// Values a plan sets
eq('Solo Basic on a solo dojo', planValues(soloBasic, soloDojo, 0, 0), {
  collections_enabled: false, membership_reports_enabled: false, sensei_logins_enabled: false, owner_branches_enabled: true,
  fees_enabled: false, grading_enabled: false, partner_limit: 0, branch_limit: null, client_limit: 50, pt_limit: 50 })
eq('grading not applied to a yoga solo', 'grading_enabled' in planValues(soloPro, yogaSolo, 0, 0), false)
eq('pt_limit not set for a yoga solo', 'pt_limit' in planValues(soloPro, yogaSolo, 0, 0), false)
eq('legacy sets nothing', planValues(legacy, dojo, 0, 0), {})

// Confirm sheet
const ch = planChanges(soloDojo, planValues(soloBasic, soloDojo, 0, 0))
eq('Solo Basic changes on a solo dojo', ch.map(c => `${c.key}:${c.from}→${c.to}`), ['membership_reports_enabled:true→false', 'fees_enabled:true→false', 'grading_enabled:true→false'])
eq('column missing on the row is skipped', planChanges({ client_limit: 10 }, { client_limit: 50, fees_enabled: false }).map(c => c.key), ['client_limit'])
eq('applyPatch only sends columns the row has', applyPatch({ client_limit: 1 }, { client_limit: 50, fees_enabled: false }), { client_limit: 50 })
eq('bool null = off (no change to off)', planChanges({ grading_enabled: null }, { grading_enabled: false }).length, 0)

// Custom
const dsska = { ...dojo, client_limit: 80, pt_limit: 80, partner_limit: 2, membership_reports_enabled: true, collections_enabled: true, owner_branches_enabled: true }
eq('DSSKA on School S with bonus 20 is not Custom', customDiffs(dsska, schoolS, row({ bonus_students: 20, is_founder: true, price_agreed_paise: 275000 })).length, 0)
const raised = customDiffs({ ...dsska, partner_limit: 3 }, schoolS, row({ bonus_students: 20 }))
eq('raising managers = Custom, listed', raised.map(diffText), ['Managers: 3 (plan: 2)'])
eq('legacy is never listed as different', customDiffs(dojo, legacy, row({ plan_id: 'lg' })).length, 0)
eq('chip: founder', planChip(schoolS, row({ is_founder: true }), 0), { text: 'School S · founder', tone: 'plan' })
eq('chip: custom', planChip(schoolS, row({}), 1).tone, 'custom')
eq('chip: legacy', planChip(legacy, row({ plan_id: 'lg' }), 0).text, 'Legacy / custom')

// Founding spots
const open = [row({ company_id: 'a', plan_id: 'sp', is_founder: true }), row({ company_id: 'b', plan_id: 'sp', is_founder: true }),
  row({ company_id: 'c', plan_id: 'sp', is_founder: false }), row({ company_id: 'd', plan_id: 'sp', is_founder: true, ends_on: '2026-12-01' })]
eq('Solo Pro: 8 of 10 left', founderSpotsLeft(soloPro, open), 8)
eq('not counting the company itself', founderSpotsLeft(soloPro, open, 'a'), 9)
eq('no founding offer = null', founderSpotsLeft(schoolS, open), null)

// Bonus carried between slabs
eq('S 20 → M 40', carryBonus(schoolS, schoolM, 20), 40)
eq('S 20 → L 67 (editable; DSSKA note says 60)', carryBonus(schoolS, schoolL, 20), 67)
eq('no bonus stays 0', carryBonus(schoolS, schoolM, 0), 0)

// Near the limit
const grow = growSuggestion(plans, schoolS, row({ price_agreed_paise: 300000 }), dojo, 58, 60)
eq('School S near limit: pack ₹3,500 before M ₹3,999', grow?.map(g => `${g.kind}:${g.pricePaise}`), ['pack:350000', 'slab:399900'])
eq('far from limit = nothing', growSuggestion(plans, schoolS, row({}), dojo, 40, 60), null)

// Feature switches
eq('fees: missing column = on', feesOn({}), true)
eq('fees: off', feesOn({ fees_enabled: false }), false)
eq('collections need fees', collectionsOn({ fees_enabled: false, collections_enabled: true }), false)
eq('collections on', collectionsOn({ fees_enabled: true, collections_enabled: true }), true)
eq('collections missing = off', collectionsOn({}), false)

console.log(failed ? `\n${failed} failed` : '\nall passed')
process.exit(failed ? 1 : 0)
