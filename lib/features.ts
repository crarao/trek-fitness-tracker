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
//   (v3, 13 Dec: no plan turns fees off any more; fees_enabled stays on for everyone and this code stays, unused)
//   collections_enabled (needs fees_enabled; Dojo plan only):
//     Collections menu, "₹X cash with staff" home line, Received cash, by-staff report section
//     (a manager's own "My collection today" only needs fees)
//   sensei_limit (v3; null / missing = no limit; Solo plan = 1): Coaches / Senseis section shows "1 of 1 sensei
//     logins used" and disables Add at the limit; create-user, set-coach-active and the database trigger
//     enforce_sensei_limit refuse adding or turning on one more. Senseis already over the limit stay on.

export type FeatureCompany = {
  fees_enabled?: boolean | null
  collections_enabled?: boolean | null
  sensei_limit?: number | null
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

/** The company's sensei / coach login limit, or null = no limit (column missing or empty). */
export function senseiLimit(company: FeatureCompany): number | null {
  const v = company?.sensei_limit
  return typeof v === 'number' && v >= 0 ? v : null
}

/** Sensei / coach logins that can still be added or turned on (active ones count); null = no limit. */
export function senseiSlotsLeft(company: FeatureCompany, activeSenseis: number): number | null {
  const limit = senseiLimit(company)
  return limit == null ? null : Math.max(0, limit - activeSenseis)
}

/** The plan message (same words as the database trigger enforce_sensei_limit). */
export function senseiLimitMessage(limit: number): string {
  return `Your plan allows ${limit} sensei login${limit === 1 ? '' : 's'}. Contact CoachBoard to add more.`
}
