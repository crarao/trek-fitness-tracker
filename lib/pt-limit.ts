// PT limit (2 Dec 2026): companies.pt_limit, set by super admin (empty = no limit), caps a gym's ACTIVE PT clients
// (role client, client_type pt, not archived). Pricing is per PT clients ("up to 100"), whatever the branches.
// Enforced in the database (trigger enforce_pt_limit, supabase/migrations/20261202120000_pt_limit.sql) for every way
// a client becomes an active PT client: Add member / lead convert (/api/create-user, which also checks first),
// Edit → PT on the client page, Restore, and a Renew that restores. The app checks first for a clear message.
// Pure helpers; check: scripts/check-pt-limit.ts.

export const PT_LIMIT_TEXT = 'PT limit reached'

// Same text as the database trigger's error
export const ptLimitMessage = (limit: number) => `${PT_LIMIT_TEXT} (${limit}). Contact CoachBoard to increase your limit.`

// Would one more active PT client go over the limit? null / undefined = no limit
export function ptLimitReached(limit: number | null | undefined, activePt: number): boolean {
  return limit != null && activePt >= limit
}

// A save refused by the trigger (Supabase error message)
export const isPtLimitError = (message: string | null | undefined) => !!message && message.includes(PT_LIMIT_TEXT)

// Does this change make someone a NEW active PT client? (an existing active PT client never counts again)
export function becomesActivePt(
  before: { client_type?: string | null; archived_at?: string | null } | null,
  after: { client_type?: string | null; archived_at?: string | null },
): boolean {
  const activePt = (p: { client_type?: string | null; archived_at?: string | null }) => p.client_type === 'pt' && !p.archived_at
  return activePt(after) && !(before && activePt(before))
}
