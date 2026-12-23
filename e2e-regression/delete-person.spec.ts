// Delete person (Payments v1 PR 1a, lib/delete-records.ts): a real delete on dev, only of people made here
// (allowDeletePerson + mayDelete in fixtures.ts; everything else is still blocked). QA Gym and QA Dojo.
// Receipt cases and an error at every step: scripts/check-delete-records.ts (the receipt tables don't exist yet).
import { test, expect, rest, e2eName, myCompanyId, callApi, createMember, archiveMember, mayDelete } from './fixtures'
import { fakeIndianMobile, todayIST } from './helpers'
import { checkTarget } from './target'
import { token, type Role } from './session'
import { usernameEmail } from '../lib/phone'
import type { Page } from '@playwright/test'

const PASSWORD = 'e2e-pass-123'

const deleteFromPage = async (page: Page) => {
  await page.getByRole('button', { name: 'Member actions' }).click()
  await page.getByRole('menuitem', { name: 'Delete', exact: true }).click() // the fixture accepts confirm()
}
const gone = async (role: Role, id: string) => {
  expect((await rest(role).get(`profiles?select=id&id=eq.${id}`)).rows, 'profile').toEqual([])
  for (const [table, column] of [['memberships', 'profile_id'], ['weekly_plans', 'client_id'], ['logged_sessions', 'client_id'], ['member_holds', 'profile_id']])
    expect((await rest(role).get(`${table}?select=id&${column}=eq.${id}`)).rows, table).toEqual([])
}
// Records as the owner's own browser would save them; each must really be there before the delete
const add = async (role: Role, table: string, row: object) => {
  const r = await rest(role).post<{ id: string }>(table, row)
  expect(r.rows.length, `${table}: ${r.error}`).toBe(1)
  return r.rows[0].id
}
const addTraining = async (role: Role, companyId: string, id: string) => {
  const planId = await add(role, 'weekly_plans', { client_id: id, week_start: todayIST(), plan_details: 'E2E plan' })
  const sessionId = await add(role, 'logged_sessions', { client_id: id, session_date: todayIST(), duration_minutes: 30, notes: 'E2E', logged_by: rest(role).userId, weekly_plan_id: planId })
  await add(role, 'session_feedback', { session_id: sessionId, admin_feedback: 'E2E feedback' })
  await add(role, 'memberships', { profile_id: id, company_id: companyId, plan_type: '1 Month', amount_paid: 1000, start_date: todayIST(), end_date: '2099-01-01' })
}
const signIn = async (email: string) => {
  const res = await fetch(`${checkTarget().supabaseUrl}/auth/v1/token?grant_type=password`, {
    method: 'POST', headers: { apikey: token('gymOwner').apikey, 'content-type': 'application/json' }, body: JSON.stringify({ email, password: PASSWORD }),
  })
  return res.status
}

test.describe('Delete person', () => {
  test.use({ allowDeletePerson: true, allowedConsoleErrors: /\/api\/delete-user\b/, allowedServerErrors: /\/api\/delete-user\b/ })

  test('R53 gym member with sessions, a plan and fees: everything and the login are gone', async ({ as }) => {
    const page = await as('gymOwner')
    await page.goto('/company')
    const companyId = await myCompanyId('gymOwner')
    const username = `e2ed${Date.now().toString(36)}`.slice(0, 20)
    const id = await createMember(page, companyId, e2eName('delete me'), { no_login: false, username, password: PASSWORD, client_type: 'pt' })
    await addTraining('gymOwner', companyId, id)
    expect(await signIn(usernameEmail(username))).toBe(200)

    await mayDelete('gymOwner', id)
    await page.goto(`/company/client/${id}`)
    await expect(page.getByTestId('page-client')).toBeVisible()
    await deleteFromPage(page)
    await page.waitForURL(u => u.pathname === '/company')
    await gone('gymOwner', id)
    expect(await signIn(usernameEmail(username)), 'the login is gone').toBe(400)
  })

  test('R54 dojo student who was on hold: no profile left behind', async ({ as }) => {
    const page = await as('dojoOwner')
    await page.goto('/company')
    const companyId = await myCompanyId('dojoOwner')
    const id = await createMember(page, companyId, e2eName('was on hold'))
    await addTraining('dojoOwner', companyId, id)
    await add('dojoOwner', 'member_holds', { company_id: companyId, profile_id: id, started_on: '2026-12-01', ended_on: '2026-12-10', created_by: rest('dojoOwner').userId })
    await add('dojoOwner', 'member_holds', { company_id: companyId, profile_id: id, started_on: todayIST(), created_by: rest('dojoOwner').userId })

    await mayDelete('dojoOwner', id)
    const r = await callApi(page, '/api/delete-user', { user_id: id })
    expect(r.status, JSON.stringify(r.json)).toBe(200)
    expect(r.json.success).toBe(true)
    await gone('dojoOwner', id)
  })

  test('R55 a real database error midway: 500, no success, the page stays and says so', async ({ as }) => {
    const page = await as('gymOwner')
    await page.goto('/company')
    const companyId = await myCompanyId('gymOwner')
    const blocked = await createMember(page, companyId, e2eName('blocked'))
    const other = await createMember(page, companyId, e2eName('blocker'))
    // The other person's hold names the first one as its author: the database then refuses to remove their profile
    await add('gymOwner', 'member_holds', { company_id: companyId, profile_id: other, started_on: '2026-12-01', ended_on: '2026-12-02', created_by: blocked })
    await mayDelete('gymOwner', blocked)
    await mayDelete('gymOwner', other)

    await page.goto(`/company/client/${blocked}`)
    await expect(page.getByTestId('page-client')).toBeVisible()
    const answer = page.waitForResponse(/\/api\/delete-user$/)
    await deleteFromPage(page)
    const res = await answer
    expect(res.status()).toBe(500)
    const body = await res.json()
    expect(body.success).toBeUndefined()
    expect(body.step).toBe('profile')
    await expect(page.getByTestId('delete-problem')).toContainText('Delete stopped at "profile"')
    await expect(page.getByTestId('delete-archive-instead')).toHaveCount(0)
    expect(new URL(page.url()).pathname).toBe(`/company/client/${blocked}`)
    expect((await rest('gymOwner').get(`profiles?select=id&id=eq.${blocked}`)).rows.length).toBe(1)

    // Tidy up: once the blocking person is gone, the same delete works (a stopped delete can be tried again)
    expect((await callApi(page, '/api/delete-user', { user_id: other })).status).toBe(200)
    expect((await callApi(page, '/api/delete-user', { user_id: blocked })).status).toBe(200)
    await gone('gymOwner', blocked)
  })

  test("R56 another company's person and a coach login: refused, nothing changed", async ({ as }) => {
    const dojo = await as('dojoOwner')
    await dojo.goto('/company')
    const dojoId = await myCompanyId('dojoOwner')
    const student = await createMember(dojo, dojoId, e2eName('other company'))
    await add('dojoOwner', 'memberships', { profile_id: student, company_id: dojoId, plan_type: '1 Month', amount_paid: 500, start_date: todayIST(), end_date: '2099-01-01' })
    const gym = await as('gymOwner')
    await gym.goto('/company')
    const phone = fakeIndianMobile()
    const made = await callApi(gym, '/api/create-user', {
      email: `${phone}@getcoachboard.in`, password: phone, full_name: e2eName('coach'), company_id: await myCompanyId('gymOwner'), role: 'coach', phone,
    })
    expect(made.status, JSON.stringify(made.json)).toBe(200)
    const coach = made.json.userId as string
    await mayDelete('dojoOwner', student)
    await mayDelete('gymOwner', coach)

    const read = async () => [
      (await rest('dojoOwner').get(`profiles?select=*&id=eq.${student}`)).rows, (await rest('dojoOwner').get(`memberships?select=*&profile_id=eq.${student}`)).rows,
      (await rest('gymOwner').get(`profiles?select=*&id=eq.${coach}`)).rows,
    ]
    const before = await read()
    expect(before.map(r => r.length)).toEqual([1, 1, 1])
    for (const id of [student, coach]) {
      const r = await callApi(gym, '/api/delete-user', { user_id: id })
      expect(r.status, JSON.stringify(r.json)).toBe(403)
      expect(r.json.success).toBeUndefined()
    }
    expect(await read()).toEqual(before)
    // Archived / turned off, as elsewhere in this suite
    await archiveMember('dojoOwner', student)
    expect((await callApi(gym, '/api/set-coach-active', { coachId: coach, active: false })).status).toBe(200)
  })

  test('R57 refused because of receipts (mocked answer): stays on the page and offers Archive', async ({ as }) => {
    const page = await as('gymOwner')
    await page.goto('/company')
    const id = await createMember(page, await myCompanyId('gymOwner'), e2eName('has receipts'))
    await page.route(/\/api\/delete-user$/, route => route.fulfill({
      status: 409, contentType: 'application/json',
      body: JSON.stringify({ error: 'This person has payment receipts. Archive them instead.', code: 'has_receipts' }),
    }))
    await page.goto(`/company/client/${id}`)
    await expect(page.getByTestId('page-client')).toBeVisible()
    await deleteFromPage(page)
    await expect(page.getByTestId('delete-problem')).toContainText('This person has payment receipts. Archive them instead.')
    await page.getByTestId('delete-archive-instead').click()
    await page.getByTestId('archive-confirm').click()
    await page.waitForURL(u => u.pathname === '/company')
    const { rows } = await rest('gymOwner').get<{ archived_at: string | null }>(`profiles?select=archived_at&id=eq.${id}`)
    expect(rows[0]?.archived_at).toBeTruthy()
  })
})
