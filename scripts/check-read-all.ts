// Checks lib/read-all.ts (ROADMAP #143). Exits with 1 on a failed check.
//   npx tsc scripts/check-read-all.ts --outDir /tmp/chk --module commonjs --target es2020 --skipLibCheck && node /tmp/chk/scripts/check-read-all.js

import type { SupabaseClient } from '@supabase/supabase-js'
import { readAllRows, readSignIns, type AuthLogin } from '../lib/read-all'
import { loadMemberships, loadGymStatus, loadPtStatus } from '../lib/memberships-load'

let failed = 0
const eq = (label: string, got: unknown, want: unknown) => {
  const ok = JSON.stringify(got) === JSON.stringify(want)
  if (!ok) failed++
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${label}: ${JSON.stringify(got)}${ok ? '' : ` (want ${JSON.stringify(want)})`}`)
}
const table = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `r${i}` }))
const reader = (rows: { id: string }[], failAt = -1) => {
  let calls = 0
  return { page: async (a: number, b: number) => ++calls === failAt ? { data: null, error: { message: 'down' } } : { data: rows.slice(a, b + 1), error: null }, calls: () => calls }
}

async function main() {
  for (const [n, pages] of [[0, 1], [999, 1], [1000, 2], [1001, 2], [2500, 3]]) {
    const r = reader(table(n))
    eq(`${n} rows`, [(await readAllRows(r.page)).data?.length, r.calls()], [n, pages])
  }
  eq('a failed later page = an error, never part of the rows', await readAllRows(reader(table(1500), 2).page), { data: null, error: { message: 'down' } })
  eq('a row on two pages counts once', (await readAllRows(async a => ({ data: a ? [{ id: 'r999' }, { id: 'x' }] : table(1000), error: null }))).data?.length, 1001)
  eq('rows without an id are all kept', (await readAllRows(async () => ({ data: [{ n: 1 }, { n: 1 }], error: null }))).data?.length, 2)

  // A gym's fee periods (lib/memberships-load.ts, #150): a stand-in database that gives at most 1,000 rows, ordered or not
  const fees = table(1366)
  const calls: string[] = []
  const query = (name: string): unknown => {
    const q: Record<string, unknown> = {}
    for (const m of ['select', 'eq', 'is', 'order']) q[m] = (...a: unknown[]) => { calls.push(`${name} ${m} ${a[0]}`); return q }
    q.range = async (a: number, b: number) => ({ data: fees.slice(a, Math.min(b + 1, a + 1000)), error: null })
    return q
  }
  const db = { from: query, rpc: query } as unknown as SupabaseClient
  eq('1,366 fee periods: all read, amounts / no amounts / coach', [(await loadMemberships(db, 'c')).data?.length, (await loadGymStatus(db)).data?.length, (await loadPtStatus(db)).data?.length], [1366, 1366, 1366])
  eq('each read has a fixed order, and cancelled periods are left out', ['memberships order id', 'gym_membership_status order id', 'pt_membership_status order profile_id', 'memberships is cancelled_at', 'memberships eq company_id'].map(c => calls.includes(c)), [true, true, true, true, true])

  const logins: AuthLogin[] = Array.from({ length: 120 }, (_, i) => ({ id: `u${i}`, last_sign_in_at: i === 5 ? null : `day${i}` }))
  const list = (failPage = -1) => async (p: number) => p === failPage ? { users: [], error: 'x' } : { users: logins.slice((p - 1) * 50, p * 50), error: null }
  const one = async (id: string) => { const user = logins.find(l => l.id === id) ?? null; return { user, error: user ? null : 'x' } }
  const all = await readSignIns(list(), one, ['u110', 'u5'])
  eq('pages smaller than asked for are read to the end', [all.at.size, all.at.get('u110'), all.at.get('u5'), all.complete], [119, 'day110', undefined, true])
  const part = await readSignIns(list(2), one, ['u110', 'u3'])
  eq('list stops early: staff read one by one', [part.at.get('u110'), part.at.get('u3'), part.complete], ['day110', 'day3', true])
  eq('a staff login that can\'t be read = not complete', (await readSignIns(list(1), one, ['gone'])).complete, false)

  if (failed) { console.log(`\n${failed} failed`); process.exit(1) }
  console.log('\nAll checks passed')
}
main()
