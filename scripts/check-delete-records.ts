// Checks the delete rules (lib/delete-records.ts) against a fake database. Exits with 1 on a failed check.
//   npx tsc scripts/check-delete-records.ts --outDir /tmp/chk --module commonjs --target es2020 --skipLibCheck && node /tmp/chk/scripts/check-delete-records.js
import type { SupabaseClient } from '@supabase/supabase-js'
import { deletePerson, deleteCompanyReceipts, deleteCompanyTables, deleteCompanyFiles, COMPANY_TABLES, hasTakenPayments, isMissingTable, HAS_RECEIPTS_MESSAGE, TOOK_PAYMENTS_MESSAGE } from '../lib/delete-records'

let failed = 0
const eq = (label: string, got: unknown, want: unknown) => {
  const ok = JSON.stringify(got) === JSON.stringify(want)
  if (!ok) failed++
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${label}${ok ? '' : `\n     got  ${JSON.stringify(got)}\n     want ${JSON.stringify(want)}`}`)
}
console.error = () => {} // the rules log each stopped step

type Row = Record<string, unknown>
type Tables = Record<string, Row[]>
const MISSING = { code: 'PGRST205', message: "Could not find the table 'public.x' in the schema cache" }

// Just enough of supabase-js: filters, pages of at most 1,000, missing tables, planned errors ("delete memberships")
// and the foreign keys these rules depend on (a row still pointing at a deleted one = 23503)
const LINKS: [string, string, string][] = [ // child table, column, parent table
  ['fee_payments', 'receipt_id', 'fee_receipts'], ['fee_payments', 'membership_id', 'memberships'],
  ['staff_attendance', 'shift_id', 'staff_shifts'], ['staff_attendance', 'place_id', 'work_places'], ['staff_shifts', 'place_id', 'work_places'],
  ['fee_payments', 'profile_id', 'profiles'], ['member_holds', 'profile_id', 'profiles'], ['memberships', 'profile_id', 'profiles'],
]
function fake(tables: Tables, errors: Record<string, { code?: string; message: string }> = {}, onDelete?: (table: string) => void) {
  const log: string[] = []
  const from = (table: string) => {
    let op = 'select', range: [number, number] = [0, 999], single = false
    const filters: ((r: Row) => boolean)[] = []
    const run = () => {
      const planned = errors[`${op} ${table}`]
      if (planned) return { data: null, error: planned }
      if (!tables[table]) return { data: null, error: MISSING }
      const hit = tables[table].filter(r => filters.every(f => f(r)))
      if (op === 'select') return { data: single ? hit[0] ?? null : hit.slice(range[0], Math.min(range[1], range[0] + 999) + 1), error: null }
      for (const [child, column, parent] of LINKS)
        if (parent === table && (tables[child] || []).some(c => hit.some(h => h.id === c[column])))
          return { data: null, error: { code: '23503', message: `still referenced from ${child}` } }
      tables[table] = tables[table].filter(r => !hit.includes(r))
      log.push(table)
      onDelete?.(table)
      return { data: hit, error: null }
    }
    const q = {
      select: () => q, order: () => q, delete: () => { op = 'delete'; return q },
      eq: (c: string, v: unknown) => { filters.push(r => r[c] === v); return q },
      is: (c: string, v: unknown) => { filters.push(r => (r[c] ?? null) === v); return q },
      in: (c: string, v: unknown[]) => { filters.push(r => v.includes(r[c])); return q },
      or: (s: string) => { const parts = s.split(',').map(p => p.split('.eq.')); filters.push(r => parts.some(([c, v]) => r[c] === v)); return q },
      limit: (n: number) => { range = [0, n - 1]; return q },
      range: (a: number, b: number) => { range = [a, b]; return q },
      maybeSingle: () => { single = true; return q },
      then: (ok: (v: unknown) => unknown, bad: (e: unknown) => unknown) => Promise.resolve().then(run).then(ok, bad),
    }
    return q
  }
  const auth = { admin: { deleteUser: async (id: string) => {
    if (errors['login']) return { error: errors['login'] }
    log.push(`login ${id}`)
    return { error: null }
  } } }
  return { db: { from, auth } as unknown as SupabaseClient, tables, log }
}

const people = (): Tables => ({
  profiles: [{ id: 'p', role: 'client' }, { id: 'sib', role: 'client' }, { id: 'coach', role: 'coach' }, { id: 'owner', role: 'company_admin' }, { id: 'mgr', role: 'partner' }],
  logged_sessions: [{ id: 's1', client_id: 'p' }, { id: 's2', client_id: 'sib' }],
  session_feedback: [{ id: 'f1', session_id: 's1' }, { id: 'f2', session_id: 's2' }],
  weekly_plans: [{ id: 'w1', client_id: 'p' }, { id: 'w2', client_id: 'sib' }],
  memberships: [{ id: 'm1', profile_id: 'p', company_id: 'c' }, { id: 'm2', profile_id: 'sib', company_id: 'c' }],
  member_holds: [{ id: 'h1', profile_id: 'p' }],
})
const receipts = (r: Row[], lines: Row[]): Tables => ({ ...people(), fee_receipts: r, fee_payments: lines })
const line = (id: string, receipt_id: string, profile_id = 'p', membership_id = profile_id === 'p' ? 'm1' : 'm2') => ({ id, receipt_id, profile_id, membership_id, company_id: 'c' })
const copy = <T,>(x: T): T => JSON.parse(JSON.stringify(x))

async function main() {
  eq('missing table: 42P01 and PGRST205 only', ['42P01', 'PGRST205', '42501', 'PGRST204', undefined].map(code => isMissingTable({ code })), [true, true, false, false, false])
  eq('no error is not a missing table', isMissingTable(null), false)

  // Receipt tables not there yet
  let f = fake(people())
  eq('table not found: deleted', await deletePerson(f.db, 'p'), { status: 200, body: { success: true } })
  eq('order', f.log, ['session_feedback', 'logged_sessions', 'weekly_plans', 'memberships', 'member_holds', 'profiles', 'login p'])
  eq('the other person keeps everything', [f.tables.logged_sessions, f.tables.session_feedback, f.tables.weekly_plans, f.tables.memberships].map(t => t.length), [1, 1, 1, 1])

  // Numbered and void
  for (const [name, r] of [
    ['numbered', { id: 'r1', receipt_no: 'QA/26-27/0001', legacy: false }],
    ['numbered and void', { id: 'r1', receipt_no: 'QA/26-27/0001', legacy: false, voided_at: '2026-12-22' }],
    ['not legacy, no number', { id: 'r1', receipt_no: null, legacy: false }],
  ] as [string, Row][]) {
    f = fake(receipts([r, { id: 'r0', receipt_no: null, legacy: true }], [line('l0', 'r0'), line('l1', 'r1')]))
    const before = copy(f.tables)
    eq(`${name}: 409`, await deletePerson(f.db, 'p'), { status: 409, body: { error: HAS_RECEIPTS_MESSAGE, code: 'has_receipts' } })
    eq(`${name}: nothing changed`, [f.tables, f.log], [before, []])
  }
  f = fake(receipts([{ id: 'r1', receipt_no: 'QA/26-27/0001', legacy: false }], [line('l1', 'r1', 'sib')]))
  eq("someone else's numbered receipt doesn't matter", (await deletePerson(f.db, 'p')).status, 200)
  eq('and is kept', [f.tables.fee_receipts.length, f.tables.fee_payments.length], [1, 1])

  // Legacy only (one void, one shared with a sibling)
  f = fake(receipts(
    [{ id: 'a', receipt_no: null, legacy: true }, { id: 'b', receipt_no: null, legacy: true, voided_at: 'x' }, { id: 'shared', receipt_no: null, legacy: true }],
    [line('1', 'a'), line('2', 'b'), line('3', 'shared'), line('4', 'shared', 'sib')]))
  eq('legacy only: deleted', (await deletePerson(f.db, 'p')).status, 200)
  eq('legacy order', f.log, ['session_feedback', 'logged_sessions', 'weekly_plans', 'fee_payments', 'fee_receipts', 'memberships', 'member_holds', 'profiles', 'login p'])
  eq('only the receipt with a line left stays', [f.tables.fee_receipts.map(r => r.id), f.tables.fee_payments.map(r => r.id)], [['shared'], ['4']])

  // 1,250 of each: more than one page and many id chunks
  const many = receipts(Array.from({ length: 1250 }, (_, i) => ({ id: `r${i}`, receipt_no: null, legacy: true })), Array.from({ length: 1250 }, (_, i) => line(`l${i}`, `r${i}`)))
  many.logged_sessions = Array.from({ length: 1250 }, (_, i) => ({ id: `s${i}`, client_id: 'p' }))
  many.session_feedback = Array.from({ length: 1250 }, (_, i) => ({ id: `f${i}`, session_id: `s${i}` }))
  f = fake(many)
  eq('1,250 rows: deleted', (await deletePerson(f.db, 'p')).status, 200)
  eq('1,250 rows: none left', [f.tables.fee_receipts.length, f.tables.fee_payments.length, f.tables.session_feedback.length], [0, 0, 0])
  many.fee_receipts = [...Array.from({ length: 1249 }, (_, i) => ({ id: `r${i}`, receipt_no: null, legacy: true })), { id: 'r1249', receipt_no: 'QA/26-27/0002', legacy: false }]
  many.fee_payments = Array.from({ length: 1250 }, (_, i) => line(`l${i}`, `r${i}`))
  many.profiles = people().profiles
  f = fake(many)
  eq('the numbered one is last of 1,250: 409', (await deletePerson(f.db, 'p')).status, 409)
  eq('and nothing changed', f.log, [])

  // Any other error in the checks: 500, nothing deleted
  const denied = { code: '42501', message: 'permission denied' }
  const legacy = () => receipts([{ id: 'a', receipt_no: null, legacy: true }], [line('1', 'a')])
  for (const [error, step] of [['select profiles', 'person (check)'], ['select fee_payments', 'receipts (check)'], ['select fee_receipts', 'receipts (check)'], ['select logged_sessions', 'sessions (check)']]) {
    f = fake(legacy(), { [error]: denied })
    const r = await deletePerson(f.db, 'p')
    eq(`${error} fails: 500, stopped before deleting`, [r.status, r.body.step, r.body.success, /Nothing was deleted/.test(r.body.error || ''), f.log], [500, step, undefined, true, []])
  }
  // fee_payments there but fee_receipts "not found": not "no receipts"
  f = fake(legacy(), { 'select fee_receipts': MISSING })
  eq('lines without the receipts table: 500', [(await deletePerson(f.db, 'p')).status, f.log], [500, []])

  // An error at each delete step: 500 with its name, later steps not run
  const order = ['session_feedback', 'logged_sessions', 'weekly_plans', 'fee_payments', 'fee_receipts', 'memberships', 'member_holds', 'profiles']
  const names = ['session feedback', 'sessions', 'plans', 'payment lines', 'receipts', 'memberships', 'holds', 'profile']
  for (let i = 0; i < order.length; i++) {
    f = fake(legacy(), { [`delete ${order[i]}`]: { code: 'XX000', message: 'secret database text' } })
    const r = await deletePerson(f.db, 'p')
    eq(`error at ${names[i]}: 500, stops there`, [r.status, r.body.step, r.body.success, f.log, /secret/.test(r.body.error || '')], [500, names[i], undefined, order.slice(0, i), false])
  }
  f = fake(legacy(), { login: { message: 'auth down' } })
  const login = await deletePerson(f.db, 'p')
  eq('error at login: 500', [login.status, login.body.step, login.body.success], [500, 'login', undefined])

  // A numbered receipt saved between the check and the delete: the database refuses, no success
  const race = legacy()
  f = fake(race, {}, table => { if (table === 'weekly_plans') { race.fee_receipts.push({ id: 'new', receipt_no: 'QA/26-27/0009', legacy: false }); race.fee_payments.push(line('9', 'new')) } })
  const raced = await deletePerson(f.db, 'p')
  eq('receipt saved meanwhile: stops at memberships, receipt kept', [raced.status, raced.body.step, f.tables.fee_receipts.map(r => r.id), f.tables.fee_payments.map(r => r.id)], [500, 'memberships', ['new'], ['9']])

  // Staff logins and unknown ids
  for (const id of ['coach', 'owner', 'mgr']) {
    f = fake(people())
    eq(`${id} login: 403, nothing changed`, [(await deletePerson(f.db, id)).status, f.log], [403, []])
  }
  f = fake(people())
  eq('unknown person: 404', [(await deletePerson(f.db, 'nobody')).status, f.log], [404, []])

  // Delete company
  const company = () => ({ ...receipts([{ id: 'a', company_id: 'c' }, { id: 'z', company_id: 'other' }], [line('1', 'a')]), receipt_counters: [{ company_id: 'c' }, { company_id: 'other' }] })
  f = fake(company())
  eq('company: receipts gone, in order', [await deleteCompanyReceipts(f.db, 'c'), f.log], [null, ['fee_payments', 'fee_receipts', 'receipt_counters']])
  eq("company: another company's kept", [f.tables.fee_receipts.length, f.tables.receipt_counters.length], [1, 1])
  eq('company: tables not there yet', await deleteCompanyReceipts(fake(people()).db, 'c'), null)
  f = fake(company(), { 'delete fee_receipts': denied })
  eq('company: other error stops', [(await deleteCompanyReceipts(f.db, 'c'))?.step, f.log], ['receipts', ['fee_payments']])

  // Delete company: staff attendance and the other tables that would block it
  const staff = (): Tables => ({
    ...Object.fromEntries(COMPANY_TABLES.map(t => [t, [{ id: `${t}-1`, company_id: 'c' }, { id: `${t}-2`, company_id: 'other' }]])),
    work_places: [{ id: 'pl', company_id: 'c' }, { id: 'pl2', company_id: 'other' }],
    staff_shifts: [{ id: 'sh', company_id: 'c', place_id: 'pl' }, { id: 'sh2', company_id: 'other', place_id: 'pl2' }],
    staff_attendance: [{ id: 'at', company_id: 'c', shift_id: 'sh', place_id: 'pl' }, { id: 'at2', company_id: 'other', shift_id: 'sh2', place_id: 'pl2' }],
  })
  f = fake(staff())
  eq('company tables: gone, attendance then shifts then places', [await deleteCompanyTables(f.db, 'c'), f.log.slice(-3)], [null, ['staff_attendance', 'staff_shifts', 'work_places']])
  eq("company tables: another company's kept", COMPANY_TABLES.map(t => f.tables[t].map(r => r.company_id)), COMPANY_TABLES.map(() => ['other']))
  f = fake(staff(), { 'delete staff_shifts': denied })
  eq('company tables: an error stops', [(await deleteCompanyTables(f.db, 'c'))?.step, f.tables.work_places.length], ['staff shifts', 2])

  // Delete company: its pictures only
  const bucket = (files: string[], errors: { list?: object; remove?: object } = {}) => {
    const state = { files }
    const db = { storage: { from: () => ({
      list: async (folder: string, o: { limit: number; offset: number }) => errors.list ? { data: null, error: errors.list }
        : { data: state.files.filter(p => p.startsWith(`${folder}/`)).map(p => ({ name: p.slice(folder.length + 1) })).slice(o.offset, o.offset + o.limit), error: null },
      remove: async (paths: string[]) => { if (errors.remove) return { error: errors.remove }; state.files = state.files.filter(p => !paths.includes(p)); return { error: null } },
    }) } } as unknown as SupabaseClient
    return { db, state }
  }
  const pictures = [...Array.from({ length: 230 }, (_, i) => `c/staff-${i}.jpg`), 'other/logo.png']
  let b = bucket(pictures)
  eq("pictures: all 230 gone, another company's kept", [await deleteCompanyFiles(b.db, 'c'), b.state.files], [null, ['other/logo.png']])
  eq('pictures: none is fine', await deleteCompanyFiles(bucket([]).db, 'c'), null)
  b = bucket(pictures)
  eq('pictures: no company id, nothing touched', [!!(await deleteCompanyFiles(b.db, '')), b.state.files.length], [true, 231])
  eq('pictures: errors are reported', [await deleteCompanyFiles(bucket(pictures, { list: denied }).db, 'c'), await deleteCompanyFiles(bucket(pictures, { remove: denied }).db, 'c')], [denied, denied])

  // Remove partner
  for (const column of ['created_by', 'collected_by', 'voided_by'])
    eq(`partner on a receipt (${column})`, await hasTakenPayments(fake({ fee_receipts: [{ id: 'a', [column]: 'mgr' }] }).db, 'mgr'), { taken: true, error: null })
  eq('partner on no receipt', await hasTakenPayments(fake({ fee_receipts: [{ id: 'a', created_by: 'owner' }] }).db, 'mgr'), { taken: false, error: null })
  eq('partner: table not there yet', await hasTakenPayments(fake({}).db, 'mgr'), { taken: false, error: null })
  eq('partner: other error is reported', (await hasTakenPayments(fake({ fee_receipts: [] }, { 'select fee_receipts': denied }).db, 'mgr')).error, denied)
  eq('partner message', TOOK_PAYMENTS_MESSAGE.endsWith('Turn this login off instead.'), true)

  console.log(failed ? `\n${failed} check(s) failed` : '\nAll checks passed')
  process.exit(failed ? 1 : 0)
}
main()
