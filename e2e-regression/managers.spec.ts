// Manager logins (role 'partner') and their switches (8 Dec, ROADMAP #125; lib/staff-permissions.ts,
// supabase/migrations/20261208120000_manager_permissions.sql). Uses the seeded QA Gym partner: the owner turns some
// switches off, the test checks the database and the pages, and the switches are put back to "everything on"
// (the same as before: a missing key = allowed) whatever happens.
import { test, expect, rest, callApi, myCompanyId, e2eName, createMember, archiveMember } from './fixtures'
import type { Page } from '@playwright/test'

const ALL_ON = { money: true, members: true, leads: true, coaches: true, training: true }

async function setSwitches(owner: Page, managerId: string, permissions: object) {
  const res = await callApi(owner, '/api/managers', { managerId, permissions })
  expect(res.status, `owner sets switches: ${JSON.stringify(res.json)}`).toBe(200)
}

test.describe('Managers (#125)', () => {
  // R49's own refused calls show in the browser as failed requests
  test.use({ allowedConsoleErrors: /\/api\/(managers|create-user)\b/ })

  test('R48 manager without money / enquiries / training: refused in the database, hidden on the pages', async ({ as }) => {
    const owner = await as('gymOwner')
    await owner.goto('/company')
    // Managers sit in the Manage area under the member list (8 Dec)
    await owner.getByTestId('gym-manage-toggle').click()
    await expect(owner.getByTestId('managers-section')).toBeVisible()
    const m = rest('gymPartner')
    const companyId = await myCompanyId('gymOwner')
    const memberName = e2eName('Manager target')
    const memberId = await createMember(owner, companyId, memberName)

    // The gym has memberships the owner can read (else the checks below prove nothing)
    expect((await rest('gymOwner').get('memberships?select=id&limit=1')).rows.length, 'QA Gym has memberships').toBe(1)

    await setSwitches(owner, m.userId, { ...ALL_ON, money: false, leads: false, training: false })
    try {
      // Money off: no memberships rows, no CoachBoard payments; plan + dates through the RPC, no amounts
      expect((await m.get('memberships?select=id,amount_paid&limit=5')).rows, 'manager read memberships').toEqual([])
      expect((await m.get('subscription_payments?select=id&limit=5')).rows).toEqual([])
      const rpc = await m.post('rpc/gym_membership_status', {})
      expect(rpc.status).toBeLessThan(400)
      expect(rpc.rows.length).toBeGreaterThan(0)
      expect(JSON.stringify(rpc.rows)).not.toMatch(/amount/i)
      // Enquiries off
      expect((await m.get('leads?select=id&limit=5')).rows, 'manager read leads').toEqual([])
      // Training off: a plan for the test's own member is refused
      const plan = await m.post('weekly_plans', { client_id: memberId, week_start: '2026-12-07', plan_details: 'E2E refused plan' })
      expect(plan.status, 'manager added a plan with training off').toBeGreaterThanOrEqual(400)
      expect((await rest('gymOwner').get(`weekly_plans?select=id&client_id=eq.${memberId}`)).rows).toEqual([])
      // A manager can't change their own switches from the browser (trigger protect_staff_access)
      const self = await m.patch(`profiles?id=eq.${m.userId}`, { staff_permissions: ALL_ON })
      expect(self.status, 'manager changed own switches').toBeGreaterThanOrEqual(400)

      // Pages: no amounts, no Managers section, Enquiries sends home
      const page = await as('gymPartner')
      await page.goto('/company')
      const dash = page.getByTestId('page-company').first()
      await expect(dash).toBeVisible()
      await expect(page.getByTestId('member-row').first()).toBeVisible()
      await expect(dash).not.toContainText('₹')
      await page.getByTestId('gym-manage-toggle').click()
      await expect(page.getByTestId('managers-section')).toHaveCount(0)
      await page.goto('/company/leads')
      await page.waitForURL(u => u.pathname === '/company')
      await page.goto('/company/billing')
      await page.waitForURL(u => u.pathname === '/company')
      await page.goto('/company/money')
      await page.waitForURL(u => u.pathname === '/company')
    } finally {
      await setSwitches(owner, m.userId, ALL_ON)
      await archiveMember('gymOwner', memberId)
    }

    // Back on: the manager reads memberships again
    expect((await m.get('memberships?select=id&limit=1')).rows.length, 'manager reads memberships with money on').toBe(1)
  })

  test('R49 only the owner manages managers', async ({ as }) => {
    const partner = await as('gymPartner')
    await partner.goto('/company')
    await expect(partner.getByTestId('page-company').first()).toBeVisible()
    const managerId = rest('gymPartner').userId
    // A manager can't change any manager's switches, their own included
    const res = await callApi(partner, '/api/managers', { managerId, permissions: ALL_ON })
    expect(res.status).toBe(403)
    // A manager can't add a manager
    const companyId = await myCompanyId('gymPartner')
    const add = await callApi(partner, '/api/create-user', { role: 'partner', full_name: e2eName('Manager add'), company_id: companyId, phone: '9000000000', password: '9000000000' })
    expect(add.status, 'manager added a manager').toBeGreaterThanOrEqual(400)
    // The owner can't use /api/managers on a coach (only partner logins)
    const owner = await as('gymOwner')
    await owner.goto('/company')
    const onCoach = await callApi(owner, '/api/managers', { managerId: rest('gymCoach').userId, active: false })
    expect(onCoach.status).toBe(403)
  })
})
