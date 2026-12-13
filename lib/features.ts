// Feature switches read by screens (13 Dec, plans and tiers; supabase/migrations/20261213090000_plans_tiers.sql).
// Screens check fees / Collections ONLY through these helpers, never the columns directly.
// Plans are copied onto the companies columns (lib/plan-catalogue.ts); the app never reads plan_catalogue.
//
// What each switch hides when off:
//   fees_enabled (missing column = on, so nothing changes before the SQL):
//     home: Fees to collect card, collection line, This month / revenue, Expiring / Expired stat cards
//     student list: Expiring / Expired tabs (All / Active / Archived only), fee chips, Paid column, reminders
//     add / edit student: plan, amount and dates (Joined on stays)
//     student page: membership card, Renew / Correct, fee history, Paid
//     ⋯ Manage: Revenue, Collections; manager "See money" switch (hidden and treated as off)
//     monthly reports: fee section; grading: exam fee fields, fee + UPI lines in notices
//     client app: membership card; status = Active / On hold / Archived (memberStatus)
//     database: memberships give nothing (restrictive rule "iso memberships fees")
//   collections_enabled (needs fees_enabled; schools only):
//     Collections menu, "₹X cash with staff" home line, Received cash, by-staff report section
//     (a manager's own "My collection today" only needs fees)

export type FeatureCompany = {
  fees_enabled?: boolean | null
  collections_enabled?: boolean | null
} | null | undefined

/** Fees on: the column missing (before the SQL) or null counts as on. */
export function feesOn(company: FeatureCompany): boolean {
  return company?.fees_enabled !== false
}

/** Collections (cash with staff): its own switch, and only with fees on. */
export function collectionsOn(company: FeatureCompany): boolean {
  return feesOn(company) && company?.collections_enabled === true
}

export const FEES_OFF_NOTE = 'Fees are turned off for this account.'
