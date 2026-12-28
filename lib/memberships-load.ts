// A gym's fee periods (memberships). Read page by page: the database gives at most 1,000 rows a read, and a period past
// that would be missing without an error (28 Dec: QA Gym on dev had 1,366, so a new member's balance didn't show).
// For a whole gym always use these; for one person filter by profile_id instead.
import type { SupabaseClient } from '@supabase/supabase-js'
import { readAllRows } from './read-all'

// With amounts: the owner, and managers with money. Cancelled periods left out
export const loadMemberships = <T = Record<string, unknown>>(db: SupabaseClient, companyId: string, columns = '*') =>
  readAllRows<T>((from, to) => db.from('memberships').select(columns).eq('company_id', companyId).is('cancelled_at', null).order('id').range(from, to))

// Plan and dates of every period, no amounts: a manager without money
export const loadGymStatus = <T = Record<string, unknown>>(db: SupabaseClient) =>
  readAllRows<T>((from, to) => db.rpc('gym_membership_status').order('id').range(from, to))

// Plan and dates of each PT client's latest period (one row a person): coaches
export const loadPtStatus = <T = Record<string, unknown>>(db: SupabaseClient) =>
  readAllRows<T>((from, to) => db.rpc('pt_membership_status').order('profile_id').range(from, to))
