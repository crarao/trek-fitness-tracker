// Server rules for the app's own Delete person / Delete company / Remove partner (Payments v1 PR 1a, 22 Dec;
// claude/coachboard-payments-v1-step0.md D2). The database client is passed in, so scripts/check-delete-records.ts
// can run every case (receipts, an error at each step) against a fake one.
//
// Every check runs before anything is deleted, every step's error is read, and the first error stops the delete.
// The receipt tables don't exist until the payments SQL has run: only a "table not found" error counts as
// "no receipts"; any other error stops.
import type { SupabaseClient } from '@supabase/supabase-js'

export const HAS_RECEIPTS_MESSAGE = 'This person has payment receipts. Archive them instead.'
export const HAS_RECEIPTS_CODE = 'has_receipts'
export const TOOK_PAYMENTS_MESSAGE = 'This login has recorded payments. Turn this login off instead.'

type DbError = { code?: string; message?: string } | null
export type DeleteResult = { status: number; body: { success?: true; error?: string; code?: string; step?: string } }

/** The table isn't there yet: Postgres 42P01, or PostgREST PGRST205 (not in its schema cache). Nothing else. */
export function isMissingTable(error: DbError): boolean {
  return error?.code === '42P01' || error?.code === 'PGRST205'
}

const PAGE = 1000   // Supabase returns at most 1,000 rows a read
const CHUNK = 100   // ids per .in(): more makes the address too long

function chunks<T>(list: T[]): T[][] {
  const out: T[][] = []
  for (let i = 0; i < list.length; i += CHUNK) out.push(list.slice(i, i + CHUNK))
  return out
}

/** Every row of a read, page by page. The query must have a fixed order. */
async function readAll<T>(page: (from: number, to: number) => PromiseLike<{ data: unknown; error: DbError }>): Promise<{ rows: T[]; error: DbError }> {
  const rows: T[] = []
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await page(from, from + PAGE - 1)
    if (error) return { rows: [], error }
    const got = (data || []) as T[]
    rows.push(...got)
    if (got.length < PAGE) return { rows, error: null }
  }
}

type PersonReceipts = { numbered: boolean; legacyIds: string[]; error: DbError }

/** The person's receipts, void ones too. Anything but an unnumbered legacy row counts as numbered. */
async function personReceipts(db: SupabaseClient, personId: string): Promise<PersonReceipts> {
  const none = { numbered: false, legacyIds: [] }
  const lines = await readAll<{ receipt_id: string }>((a, b) =>
    db.from('fee_payments').select('receipt_id').eq('profile_id', personId).order('id').range(a, b))
  if (lines.error) return { ...none, error: isMissingTable(lines.error) ? null : lines.error }
  const ids = [...new Set(lines.rows.map(l => l.receipt_id))]
  const legacyIds: string[] = []
  for (const part of chunks(ids)) {
    const { data, error } = await db.from('fee_receipts').select('id, receipt_no, legacy').in('id', part)
    if (error) return { ...none, error }
    const rows = (data || []) as { id: string; receipt_no: string | null; legacy: boolean | null }[]
    if (rows.length !== part.length) return { ...none, error: { message: 'a receipt could not be read' } }
    if (rows.some(r => r.receipt_no != null || r.legacy !== true)) return { ...none, numbered: true, error: null }
    legacyIds.push(...rows.map(r => r.id))
  }
  return { numbered: false, legacyIds, error: null }
}

/**
 * Delete a client and everything they own. The route checks who is asking (their own gym's staff) first.
 * Tables that cascade from profiles (attendance, belts, certificates, leave, …) go with the profile row.
 */
export async function deletePerson(db: SupabaseClient, personId: string): Promise<DeleteResult> {
  const stop = (step: string, error: DbError, started: boolean): DeleteResult => {
    console.error('delete-user', step, error)
    return {
      status: 500,
      body: {
        step,
        error: started
          ? `Delete stopped at "${step}". Some of their records may already be gone. Try again, or contact CoachBoard.`
          : `Delete stopped at "${step}". Nothing was deleted. Try again, or contact CoachBoard.`,
      },
    }
  }

  // ---- Checks: nothing is deleted until all of them pass ----
  const person = await db.from('profiles').select('id, role').eq('id', personId).maybeSingle()
  if (person.error) return stop('person (check)', person.error, false)
  if (!person.data) return { status: 404, body: { error: 'Person not found' } }
  // Staff logins are turned off, never deleted here (super admin included)
  if (person.data.role !== 'client') return { status: 403, body: { error: 'Only a member can be deleted here' } }

  const receipts = await personReceipts(db, personId)
  if (receipts.error) return stop('receipts (check)', receipts.error, false)
  if (receipts.numbered) return { status: 409, body: { error: HAS_RECEIPTS_MESSAGE, code: HAS_RECEIPTS_CODE } }

  const sessions = await readAll<{ id: string }>((a, b) =>
    db.from('logged_sessions').select('id').eq('client_id', personId).order('id').range(a, b))
  if (sessions.error) return stop('sessions (check)', sessions.error, false)

  // ---- Delete, in the order of CLAUDE.md → Delete cascade order ----
  for (const part of chunks(sessions.rows.map(s => s.id))) {
    const { error } = await db.from('session_feedback').delete().in('session_id', part)
    if (error) return stop('session feedback', error, true)
  }
  const sessionsGone = await db.from('logged_sessions').delete().eq('client_id', personId)
  if (sessionsGone.error) return stop('sessions', sessionsGone.error, true)
  const plansGone = await db.from('weekly_plans').delete().eq('client_id', personId)
  if (plansGone.error) return stop('plans', plansGone.error, true)

  // Legacy (pre-receipt) rows only: this person's lines, then the receipts left with no lines.
  // A numbered receipt made since the check isn't in the list, so its line stops the memberships step below.
  for (const part of chunks(receipts.legacyIds)) {
    const lines = await db.from('fee_payments').delete().eq('profile_id', personId).in('receipt_id', part)
    if (lines.error) return stop('payment lines', lines.error, true)
    const left = await readAll<{ receipt_id: string }>((a, b) =>
      db.from('fee_payments').select('receipt_id').in('receipt_id', part).order('id').range(a, b))
    if (left.error) return stop('receipts', left.error, true)
    const used = new Set(left.rows.map(l => l.receipt_id))
    const empty = part.filter(id => !used.has(id))
    if (!empty.length) continue
    const gone = await db.from('fee_receipts').delete().in('id', empty).eq('legacy', true).is('receipt_no', null)
    if (gone.error) return stop('receipts', gone.error, true)
  }

  const membershipsGone = await db.from('memberships').delete().eq('profile_id', personId)
  if (membershipsGone.error) return stop('memberships', membershipsGone.error, true)
  const holdsGone = await db.from('member_holds').delete().eq('profile_id', personId)
  if (holdsGone.error) return stop('holds', holdsGone.error, true)

  const profileGone = await db.from('profiles').delete().eq('id', personId).eq('role', 'client').select('id')
  if (profileGone.error) return stop('profile', profileGone.error, true)
  if (!profileGone.data?.length) return stop('profile', { message: 'no row was removed' }, true)
  const loginGone = await db.auth.admin.deleteUser(personId)
  if (loginGone.error) return stop('login', loginGone.error, true)

  return { status: 200, body: { success: true } }
}

/** Delete company: its payment lines, receipts and counters, before the memberships. The failed step, or null. */
export async function deleteCompanyReceipts(db: SupabaseClient, companyId: string): Promise<{ step: string; error: DbError } | null> {
  for (const [table, step] of [['fee_payments', 'payment lines'], ['fee_receipts', 'receipts'], ['receipt_counters', 'receipt counters']]) {
    const { error } = await db.from(table).delete().eq('company_id', companyId)
    if (error && !isMissingTable(error)) return { step, error }
  }
  return null
}

// Tables that hold a company's rows and don't go with the company by themselves, in the order they must go:
// before the members, because they also point at staff profiles; attendance and shifts before the places they name.
export const COMPANY_TABLES = [
  'member_holds', 'monthly_reports', 'student_count_snapshots', 'dojo_subscriptions', 'company_plans', // approved by Anand, 18 Dec
  'staff_attendance', 'staff_shifts', 'work_places', // approved by Anand, 23 Dec
]

/** Delete those rows for one company. The failed step, or null. */
export async function deleteCompanyTables(db: SupabaseClient, companyId: string): Promise<{ step: string; error: DbError } | null> {
  for (const table of COMPANY_TABLES) {
    const { error } = await db.from(table).delete().eq('company_id', companyId)
    if (error) return { step: table.replace(/_/g, ' '), error }
  }
  return null
}

/** The company's uploaded pictures (logo, banner, staff photos): bucket "branding", folder <company id>. */
export async function deleteCompanyFiles(db: SupabaseClient, companyId: string): Promise<{ message: string } | null> {
  // An empty id would list every company's folder
  if (!companyId) return { message: 'no company' }
  const bucket = db.storage.from('branding')
  const paths: string[] = []
  for (let offset = 0; ; offset += CHUNK) {
    const { data, error } = await bucket.list(companyId, { limit: CHUNK, offset, sortBy: { column: 'name', order: 'asc' } })
    if (error) return error
    paths.push(...(data || []).map(f => `${companyId}/${f.name}`))
    if ((data || []).length < CHUNK) break
  }
  for (const part of chunks(paths)) {
    const { error } = await bucket.remove(part)
    if (error) return error
  }
  return null
}

/** Did this login enter, collect or void any receipt? (Remove partner: then it is turned off, not removed.) */
export async function hasTakenPayments(db: SupabaseClient, userId: string): Promise<{ taken: boolean; error: DbError }> {
  const { data, error } = await db.from('fee_receipts').select('id')
    .or(`created_by.eq.${userId},collected_by.eq.${userId},voided_by.eq.${userId}`).limit(1)
  if (error) return { taken: false, error: isMissingTable(error) ? null : error }
  return { taken: !!data?.length, error: null }
}
