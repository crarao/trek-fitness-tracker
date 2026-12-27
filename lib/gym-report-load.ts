// Reads for the gym monthly report (lib/gym-report.ts). Browser only (the signed-in owner / manager / super
// admin; RLS keeps it to their gym). Every list is read in pages of 1000 and id lists in chunks of 100.

import type { SupabaseClient } from '@supabase/supabase-js'
import { loadGymStaff } from './gym-staff'
import { loadHolds } from './holds'
import type { PayLine } from './payments'
import { loadPayLines } from './payments-load'
import { EXERCISE_LOG_COLUMNS } from './exercise-logs'
import {
  buildGymReport, membershipSection, monthRange, prevMonth, asOfDay, activeOn,
  type GymReportData, type MembershipSection, type ReportClient, type ReportSession, type ReportLog, type ReportStaff, type ReportMembership,
} from './gym-report'

const PAGE = 1000
const CHUNK = 100

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Query = any

async function readAll<T>(make: () => Query): Promise<T[]> {
  const out: T[] = []
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await make().range(from, from + PAGE - 1)
    if (error) throw new Error(error.message)
    out.push(...((data || []) as T[]))
    if (!data || data.length < PAGE) return out
  }
}

async function readChunked<T>(ids: string[], make: (chunk: string[]) => Query): Promise<T[]> {
  const out: T[] = []
  for (let i = 0; i < ids.length; i += CHUNK) out.push(...await readAll<T>(() => make(ids.slice(i, i + CHUNK))))
  return out
}

async function loadStaff(db: SupabaseClient, companyId: string, role: string): Promise<ReportStaff[]> {
  if (role !== 'super_admin') return loadGymStaff(companyId)
  // gym_staff() answers for the caller's own gym only; super admin reads profiles directly
  const { data } = await db.from('profiles').select('id, full_name, role, archived_at')
    .eq('company_id', companyId).in('role', ['company_admin', 'partner', 'coach'])
  return (data || []) as ReportStaff[]
}

export async function computeGymReport(db: SupabaseClient, opts: {
  companyId: string; month: string; today: string; role: string; soloCoach: boolean
}): Promise<GymReportData> {
  const { companyId, month, today } = opts
  const asOf = asOfDay(month, today)
  const windowFrom = monthRange(prevMonth(month)).from

  const [clients, staff, holds] = await Promise.all([
    readAll<ReportClient & { client_type?: string | null }>(() => db.from('profiles').select('*')
      .eq('company_id', companyId).eq('role', 'client').eq('client_type', 'pt').order('id')),
    loadStaff(db, companyId, opts.role),
    loadHolds(db, companyId, { from: asOf, to: asOf }),
  ])
  const ids = clients.map(c => c.id)

  type SessionRow = ReportSession & { id: string }
  const sessions = await readChunked<SessionRow>(ids, chunk => db.from('logged_sessions')
    .select('id, client_id, session_date, logged_by').in('client_id', chunk)
    .gte('session_date', windowFrom).lte('session_date', asOf).order('id'))

  // Last session before the window, only for clients with none in it (they may be at risk)
  const seen = new Set(sessions.map(s => s.client_id))
  const candidates = clients.filter(c => activeOn(c, asOf) && !seen.has(c.id)).map(c => c.id)
  const earlierLast: Record<string, string> = {}
  for (let i = 0; i < candidates.length; i += 10) {
    const part = candidates.slice(i, i + 10)
    const found = await Promise.all(part.map(id => db.from('logged_sessions').select('session_date')
      .eq('client_id', id).lt('session_date', windowFrom).order('session_date', { ascending: false }).limit(1)))
    found.forEach((r, j) => { const d = r.data?.[0]?.session_date; if (d) earlierLast[part[j]] = String(d).slice(0, 10) })
  }

  // Exercise weights of the window's sessions (an error = no exercise_logs table: no weights)
  const bySession = new Map(sessions.map(s => [s.id, s]))
  let logs: ReportLog[] = []
  try {
    type LogRow = { session_id: string; exercise_name: string; set_details?: unknown; sets?: number | null; reps?: number | null; weight?: number | null }
    const rows = await readChunked<LogRow>(sessions.map(s => s.id), chunk => db.from('exercise_logs')
      .select(EXERCISE_LOG_COLUMNS).in('session_id', chunk).order('id'))
    logs = rows.flatMap(l => {
      const s = bySession.get(l.session_id)
      return s ? [{ ...l, client_id: s.client_id, session_date: s.session_date }] : []
    })
  } catch { logs = [] }

  return buildGymReport({ month, today, clients, sessions, earlierLast, logs, staff, holds, soloCoach: opts.soloCoach })
}

// Everyone (archived too), every fee period and every payment: what the Money page and the membership section count from.
// Throws when a read fails: no totals rather than wrong ones.
export async function loadFeeBook(db: SupabaseClient, companyId: string): Promise<{ clients: ReportClient[]; memberships: ReportMembership[]; received: PayLine[] }> {
  const [clients, memberships, received] = await Promise.all([
    readAll<ReportClient>(() => db.from('profiles').select('*').eq('company_id', companyId).eq('role', 'client').order('id')),
    readAll<ReportMembership>(() => db.from('memberships').select('*').eq('company_id', companyId).order('id')),
    loadPayLines(db, { companyId }),
  ])
  if (!received) throw new Error('Payments couldn’t be loaded')
  return { clients, memberships, received }
}

// Live membership section (never saved). Only call it for people who can see money.
export async function computeMembershipSection(db: SupabaseClient, opts: {
  companyId: string; month: string; today: string; baseCurrency: string
}): Promise<MembershipSection> {
  const asOf = asOfDay(opts.month, opts.today)
  const [book, holds] = await Promise.all([loadFeeBook(db, opts.companyId), loadHolds(db, opts.companyId, { from: asOf, to: asOf })])
  return membershipSection({ month: opts.month, today: opts.today, ...book, baseCurrency: opts.baseCurrency, holds })
}
