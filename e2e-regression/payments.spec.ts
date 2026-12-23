// Payments v1, PR 1b: the database functions, called as each role with its own login
// (supabase/migrations/20261222120000_payments_v1.sql). No screens yet. Skipped until that SQL has run on dev.
// Every person here is made by the test and archived at the end; receipts stay (nothing is deleted).
import { test, expect, rest, e2eName, myCompanyId, createMember, archiveMember, callApi } from './fixtures'
import { isAllowedRequest } from '../e2e/fixtures'
import { todayIST } from './helpers'
import type { Role } from './session'
import type { Page } from '@playwright/test'

type Saved = { ok: boolean; repeated: boolean; receipt_id: string | null; receipt_no: string | null; share_token: string | null; voided: boolean; membership_ids: string[] }
const save = (role: Role, payload: object) => rest(role).rpc<Saved>('record_payment', { payload })
const newId = () => crypto.randomUUID()
const period = (profile_id: string, price: number, paying: number, extra: object = {}) =>
  ({ profile_id, plan_type: '3 Months', start_date: todayIST(), end_date: '2099-01-01', price, paying, ...extra })
const ok = (r: { status: number; data: Saved | null; error?: string }) => {
  expect(r.status, r.error).toBe(200)
  return r.data!
}
const refused = (r: { status: number; error?: string }, message: RegExp | string) => {
  expect(r.status).toBeGreaterThanOrEqual(400)
  expect(r.error).toMatch(message)
}
const received = async (role: Role, membershipId: string) =>
  (await rest(role).get<{ amount: number; fee_receipts: { voided_at: string | null } }>(
    `fee_payments?select=amount,fee_receipts!inner(voided_at)&membership_id=eq.${membershipId}&fee_receipts.voided_at=is.null`))
    .rows.reduce((sum, l) => sum + Number(l.amount), 0)

const needSql = async () => {
  const probe = await rest('gymOwner').get('fee_receipts?select=id&limit=1')
  // Only "table not found" skips; any other error must fail
  test.skip(probe.status === 404 && /PGRST205/.test(probe.error || ''), 'payments SQL not run on dev yet')
  expect(probe.status, probe.error).toBe(200)
}
const person = async (page: Page, role: Role, what: string) => {
  await page.goto('/company')
  return createMember(page, await myCompanyId(role), e2eName(what))
}

test('R58 smoke tests can never record or void a payment', () => {
  const at = (rpc: string) => `https://example.supabase.co/rest/v1/rpc/${rpc}`
  for (const method of ['POST', 'GET', 'HEAD']) {
    expect(isAllowedRequest(method, at('record_payment'))).toBe(false)
    expect(isAllowedRequest(method, at('void_receipt?x=1'))).toBe(false)
  }
  expect(isAllowedRequest('POST', at('check_payment_ref'))).toBe(true)
  expect(isAllowedRequest('POST', at('gym_membership_status'))).toBe(true)
  expect(isAllowedRequest('OPTIONS', at('record_payment'))).toBe(true) // the browser's own preflight, runs nothing
})

for (const [role, other, label] of [['gymOwner', 'dojoOwner', 'QA Gym'], ['dojoOwner', 'gymOwner', 'QA Dojo']] as [Role, Role, string][]) {
  test(`R59 ${label}: pay, part-pay, retry, two at once, reference, not paid yet`, async ({ as }) => {
    await needSql()
    const page = await as(role)
    const a = await person(page, role, 'payer A')
    const b = await createMember(page, await myCompanyId(role), e2eName('payer B'))
    try {
      // Full UPI payment, no reference
      const request_id = newId()
      const full = { request_id, mode: 'upi', lines: [period(a, 4500, 4500)] }
      // A double tap: the same save twice at the same moment, then once more later
      const twice = await Promise.all([save(role, full), save(role, full)])
      const [one, two] = twice.map(ok)
      expect(one.receipt_no).toMatch(/^[A-Z0-9-]+\/\d\d-\d\d\/\d{4,}$/)
      expect(one.share_token).toMatch(/^[A-Za-z0-9_-]{24}$/)
      expect([two.receipt_id, two.membership_ids]).toEqual([one.receipt_id, one.membership_ids])
      expect([one.repeated, two.repeated].sort()).toEqual([false, true])
      expect(ok(await save(role, full)).receipt_id).toBe(one.receipt_id)
      expect((await rest(role).get(`memberships?select=id&profile_id=eq.${a}`)).rows.length, 'one period').toBe(1)
      const row = (await rest(role).get<Record<string, unknown>>(`fee_receipts?select=*&id=eq.${one.receipt_id}`)).rows[0]
      expect([row.issued_on, Number(row.total), row.mode, row.mode_ref, row.legacy, row.created_by]).toEqual([todayIST(), 4500, 'upi', null, false, rest(role).userId])

      // Two phones, two payments at the same moment: two numbers
      const pair = (await Promise.all([a, b].map(id => save(role, { request_id: newId(), mode: 'cash', lines: [period(id, 100, 100)] })))).map(ok)
      expect(new Set(pair.map(p => p.receipt_no)).size).toBe(2)

      // Two people on one receipt: two lines, one total
      const both = ok(await save(role, { request_id: newId(), mode: 'bank', lines: [period(a, 200, 200), period(b, 300, 300)] }))
      expect((await rest(role).get(`fee_payments?select=id&receipt_id=eq.${both.receipt_id}`)).rows.length).toBe(2)
      expect(Number((await rest(role).get<{ total: number }>(`fee_receipts?select=total&id=eq.${both.receipt_id}`)).rows[0].total)).toBe(500)

      // 3,000 of 4,500, then too much, then the rest; two people paying the same balance at once: only one goes through
      const part = ok(await save(role, { request_id: newId(), mode: 'upi', lines: [period(b, 4500, 3000)] }))
      const mid = part.membership_ids[0]
      const balance = (paying: number) => save(role, { request_id: newId(), mode: 'cash', lines: [{ membership_id: mid, paying }] })
      refused(await balance(1500.01), 'more than what is due')
      const race = await Promise.all([balance(1500), balance(1500)])
      expect(race.map(r => r.status < 400).sort()).toEqual([false, true])
      expect(await received(role, mid)).toBe(4500)
      refused(await balance(1), 'more than what is due')

      // Not paid yet: a period, no receipt; a retry doesn't add a second period
      const unpaid = { request_id: newId(), lines: [period(a, 900, 0)] }
      const later = ok(await save(role, unpaid))
      expect([later.receipt_id, later.membership_ids.length]).toEqual([null, 1])
      const again = ok(await save(role, unpaid))
      expect([again.repeated, again.membership_ids]).toEqual([true, later.membership_ids])

      // Reference: found whatever the case and spaces, never blocked, never in another company
      const ref = `E2E${Date.now()}`
      const withRef = ok(await save(role, { request_id: newId(), mode: 'upi', mode_ref: ref, lines: [period(a, 10, 10)] }))
      const typed = ` ${ref.toLowerCase().slice(0, 5)} ${ref.toLowerCase().slice(5)} `
      expect((await rest(role).post('rpc/check_payment_ref', { p_ref: typed })).rows).toEqual([{ receipt_no: withRef.receipt_no, issued_on: todayIST() }])
      expect((await rest(other).post('rpc/check_payment_ref', { p_ref: ref })).rows).toEqual([])
      expect(ok(await save(role, { request_id: newId(), mode: 'upi', mode_ref: typed, lines: [period(a, 10, 10)] })).receipt_no).not.toBe(withRef.receipt_no)

      // Currencies: exactly the ones this company is set up for (QA Gym may take more than INR), saved as sent
      const co = (await rest(role).get<{ currency: string; allowed_currencies: string[] }>(`companies?select=currency,allowed_currencies&id=eq.${await myCompanyId(role)}`)).rows[0]
      for (const currency of ['INR', 'AED', 'USD', 'CAD', 'EUR']) {
        const r = await save(role, { request_id: newId(), mode: 'cash', lines: [period(a, 10, 10, { currency })] })
        if (currency !== co.currency && !co.allowed_currencies.includes(currency)) { refused(r, 'currency'); continue }
        const { receipt_id } = ok(r)
        expect((await rest(role).get<{ currency: string }>(`fee_receipts?select=currency&id=eq.${receipt_id}`)).rows[0].currency).toBe(currency)
      }
      refused(await save(role, { request_id: newId(), mode: 'cash', lines: [period(a, 10, 10), period(b, 10, 10, { currency: 'EUR' })] }), 'currency')

      // Refused, and nothing saved
      const count = async () => (await rest(role).get(`memberships?select=id&profile_id=in.(${a},${b})`)).rows.length
      const before = await count()
      const tomorrow = new Date(Date.now() + 5.5 * 3600_000 + 86400_000).toISOString().slice(0, 10)
      const bad = (extra: object, line: object) => save(role, { request_id: newId(), mode: 'upi', ...extra, lines: [line] })
      refused(await bad({ paid_on: tomorrow }, period(a, 10, 10)), 'future')
      refused(await bad({}, period(a, 10, 11)), 'more than what is due')
      refused(await bad({}, period(a, 10, -1)), 'valid amount')
      refused(await bad({ mode: 'not_recorded' }, period(a, 10, 10)), 'how it was paid')
      expect(await count()).toBe(before)
    } finally {
      for (const id of [a, b]) await archiveMember(role, id)
    }
  })

  test(`R60 ${label}: void, cancel the period, and no way around the functions`, async ({ as }) => {
    await needSql()
    const page = await as(role)
    const a = await person(page, role, 'void')
    try {
      const saved = ok(await save(role, { request_id: newId(), mode: 'upi', lines: [period(a, 1000, 1000)] }))
      const mid = saved.membership_ids[0]
      refused(await rest(role).rpc('void_receipt', { p_receipt_id: saved.receipt_id, p_reason: '  ' }), 'reason')
      // Void only: the money goes, the period stays and is due again
      expect((await rest(role).rpc('void_receipt', { p_receipt_id: saved.receipt_id, p_reason: 'E2E wrong amount' })).data).toMatchObject({ ok: true, cancelled: [] })
      expect(await received(role, mid)).toBe(0)
      const second = ok(await save(role, { request_id: newId(), mode: 'cash', lines: [{ membership_id: mid, paying: 1000 }] }))
      expect(second.receipt_id).not.toBe(saved.receipt_id)
      // That receipt only paid a balance, it didn't create the period: "also cancel" leaves the period
      expect((await rest(role).rpc('void_receipt', { p_receipt_id: second.receipt_id, p_reason: 'E2E', p_cancel_period: true })).data).toMatchObject({ cancelled: [] })

      // The receipt that created the period: cancelled, and gone from the status list
      const third = ok(await save(role, { request_id: newId(), mode: 'upi', lines: [period(a, 700, 700)] }))
      expect((await rest(role).rpc('void_receipt', { p_receipt_id: third.receipt_id, p_reason: 'E2E', p_cancel_period: true })).data).toMatchObject({ cancelled: third.membership_ids })
      const status = await rest(role).post<{ id: string }>('rpc/gym_membership_status', {})
      expect(status.rows.some(m => m.id === third.membership_ids[0])).toBe(false)
      refused(await save(role, { request_id: newId(), mode: 'cash', lines: [{ membership_id: third.membership_ids[0], paying: 1 }] }), 'cancelled')

      // Straight to the tables, as the owner: nothing changes
      expect((await rest(role).patch(`fee_receipts?id=eq.${third.receipt_id}`, { voided_at: null })).status).toBeGreaterThanOrEqual(400)
      expect((await rest(role).post('fee_payments', { receipt_id: third.receipt_id, profile_id: a, membership_id: mid, amount: 1, company_id: await myCompanyId(role) })).status).toBeGreaterThanOrEqual(400)
      expect((await rest(role).get('receipt_counters?select=*')).status).toBeGreaterThanOrEqual(400)
      expect((await rest(role).patch(`memberships?id=eq.${third.membership_ids[0]}`, { cancelled_at: null })).status).toBeGreaterThanOrEqual(400)
      expect((await rest(role).rpc('payments_backfill', { p_cutoff: '2026-01-01' })).status).toBeGreaterThanOrEqual(400)
    } finally {
      await archiveMember(role, a)
    }
  })
}

test('R61 another company, coaches and senseis: no receipts, no payments', async ({ as }) => {
  await needSql()
  const page = await as('gymOwner')
  const a = await person(page, 'gymOwner', 'isolation')
  try {
    const request_id = newId()
    const saved = ok(await save('gymOwner', { request_id, mode: 'upi', lines: [period(a, 500, 200)] }))
    for (const role of ['dojoOwner', 'soloOwner', 'gymCoach', 'dojoSensei'] as Role[]) {
      expect((await rest(role).get(`fee_receipts?select=id&id=eq.${saved.receipt_id}`)).rows, `${role} read a receipt`).toEqual([])
      expect((await rest(role).get(`fee_payments?select=id&receipt_id=eq.${saved.receipt_id}`)).rows, `${role} read a payment`).toEqual([])
      refused(await save(role, { request_id: newId(), mode: 'upi', lines: [period(a, 10, 10)] }), /Not allowed|Person not found/)
      refused(await save(role, { request_id: newId(), mode: 'upi', lines: [{ membership_id: saved.membership_ids[0], paying: 1 }] }), /Not allowed|Fee period not found/)
      refused(await rest(role).rpc('void_receipt', { p_receipt_id: saved.receipt_id, p_reason: 'E2E' }), /Not allowed|Receipt not found/)
      // The same request id elsewhere never gives back this company's receipt
      const same = await save(role, { request_id, mode: 'upi', lines: [period(a, 10, 10)] })
      refused(same, /Not allowed|Person not found/)
      expect(same.error).not.toContain(saved.receipt_no!)
    }
    expect((await rest('gymCoach').get('fee_receipts?select=id&limit=1')).rows).toEqual([])
    expect((await rest('dojoSensei').get('fee_receipts?select=id&limit=1')).rows).toEqual([])
  } finally {
    await archiveMember('gymOwner', a)
  }
})

test('R62 manager: with money sees all but never voids; without money only their own from today, no balances', async ({ as }) => {
  await needSql()
  const ALL_ON = { money: true, members: true, leads: true, coaches: true, training: true }
  const owner = await as('gymOwner')
  const a = await person(owner, 'gymOwner', 'manager')
  const m = rest('gymPartner')
  const setSwitches = async (permissions: object) => {
    const r = await callApi(owner, '/api/managers', { managerId: m.userId, permissions })
    expect(r.status, JSON.stringify(r.json)).toBe(200)
  }
  try {
    const byOwner = ok(await save('gymOwner', { request_id: newId(), mode: 'upi', lines: [period(a, 500, 200)] }))
    await setSwitches(ALL_ON)
    expect((await m.get(`fee_receipts?select=id&id=eq.${byOwner.receipt_id}`)).rows.length).toBe(1)
    refused(await m.rpc('void_receipt', { p_receipt_id: byOwner.receipt_id, p_reason: 'E2E' }), 'Not allowed')
    expect((await m.patch(`memberships?id=eq.${byOwner.membership_ids[0]}`, { cancelled_at: new Date().toISOString() })).status, 'cancelled by hand').toBeGreaterThanOrEqual(400)

    await setSwitches({ ...ALL_ON, money: false })
    expect((await m.get(`fee_receipts?select=id&id=eq.${byOwner.receipt_id}`)).rows, "read the owner's receipt").toEqual([])
    expect((await m.get(`fee_payments?select=id&receipt_id=eq.${byOwner.receipt_id}`)).rows).toEqual([])
    refused(await save('gymPartner', { request_id: newId(), mode: 'cash', lines: [{ membership_id: byOwner.membership_ids[0], paying: 1 }] }), 'Not allowed')
    const own = ok(await save('gymPartner', { request_id: newId(), mode: 'cash', lines: [period(a, 50, 50)] }))
    expect((await m.get(`fee_receipts?select=id&id=eq.${own.receipt_id}`)).rows.length, 'their own').toBe(1)
    expect((await m.get(`fee_payments?select=id&receipt_id=eq.${own.receipt_id}`)).rows.length).toBe(1)
    refused(await m.rpc('void_receipt', { p_receipt_id: own.receipt_id, p_reason: 'E2E' }), 'Not allowed')

    await setSwitches({ ...ALL_ON, members: false })
    refused(await save('gymPartner', { request_id: newId(), mode: 'cash', lines: [period(a, 50, 50)] }), 'Not allowed')
  } finally {
    await setSwitches(ALL_ON)
    await archiveMember('gymOwner', a)
  }
})
