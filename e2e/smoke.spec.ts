// Smoke tests: run after every production deploy, daily, and by hand (CLAUDE.md → Smoke tests).
// Read-only: the fixture aborts and fails any write. Each test logs in fresh. Text checks only for seeded QA names.
// Only S3 and S15 are failed logins, so Supabase's login rate limit is never close.
import { test, expect, gymUrl, rootHost, loginAs, qaLogin, submitLogin } from './fixtures'

const member = (name: string) => `[data-testid="member-row"][data-name="${name}"]`

test.describe('@smoke', () => {
  test('S1 home page @smoke', async ({ page }) => {
    const res = await page.goto('/')
    expect(res?.status()).toBe(200)
    await expect(page).toHaveTitle(/CoachBoard/)
  })

  test('S2 login page @smoke', async ({ page }) => {
    await page.goto('/login')
    await expect(page.getByTestId('login-identifier')).toBeVisible()
    await expect(page.getByTestId('login-password')).toBeVisible()
    await expect(page.getByTestId('login-submit')).toBeVisible()
  })

  test.describe('wrong password', () => {
    // Supabase answers a wrong password with 400, which Chromium logs as a console error. Expected here only.
    test.use({ allowedConsoleErrors: /status of 400|\/auth\/v1\/token/ })

    test('S3 wrong password @smoke', async ({ page }) => {
      const { id } = qaLogin('gymOwner')
      await page.goto(gymUrl('qagym', '/login'))
      await submitLogin(page, id, `wrong-${Date.now()}`)
      await expect(page.getByTestId('login-error')).toBeVisible()
      expect(new URL(page.url()).pathname).toBe('/login')
    })
  })

  test('S4 logged-out guard @smoke', async ({ page }) => {
    await page.goto('/company')
    await page.waitForURL(url => url.pathname === '/login')
  })

  test('S5 branded login @smoke', async ({ page }) => {
    await page.goto(gymUrl('qagym', '/login'))
    await expect(page.getByRole('heading', { name: 'QA Gym' }).first()).toBeVisible()
  })

  test('S6 unknown gym @smoke', async ({ page }) => {
    await page.goto(gymUrl('qa-nope-xyz', '/'))
    const root = rootHost()
    await page.waitForURL(url => url.host === root || url.host === `www.${root}`)
  })

  test('S7 owner dashboard @smoke', async ({ page }) => {
    await loginAs(page, 'gymOwner')
    await expect(page.getByTestId('page-company')).toBeVisible()
    await expect(page.locator(member('QA Active'))).toBeVisible()
    // Coaches, Managers, CoachBoard plan and Settings sit in the Manage area under the list (8 Dec)
    await page.getByTestId('gym-manage-toggle').click()
    await expect(page.getByTestId('coaches-section')).toBeVisible()
    // Managers (#125): only the owner adds managers and picks what they may do
    await expect(page.getByTestId('managers-section')).toBeVisible()
    // Header names who is logged in: "<first name> · Owner"
    await expect(page.getByTestId('signed-in-as')).toContainText(/\bOwner$/)
  })

  test('S8 owner pages @smoke', async ({ page }) => {
    await loginAs(page, 'gymOwner')
    await page.goto(gymUrl('qagym', '/company/leads'))
    // The list opens on "Due"; the seeded lead may not have a follow-up today, so look at all open leads
    await page.getByTestId('leads-filter-open').click()
    await expect(page.getByTestId('page-leads')).toContainText('QA Lead')
    await page.goto(gymUrl('qagym', '/company/today'))
    await expect(page.getByTestId('page-today')).toBeVisible()
    // CoachBoard plan & payments (read-only; before db/2026-12-06-subscription-payments.md it says "not set up yet")
    await page.goto(gymUrl('qagym', '/company/billing'))
    await expect(page.getByTestId('page-billing')).toBeVisible()
    // Plan templates (19 Dec): the list and the "How templates work" box (read-only here: nothing is saved)
    await page.goto(gymUrl('qagym', '/company/templates'))
    await expect(page.getByTestId('templates-how')).toBeVisible()
  })

  test('S9 partner @smoke', async ({ page }) => {
    await loginAs(page, 'gymPartner')
    await expect(page.getByTestId('page-company')).toBeVisible()
    // QA Gym keeps the default word (Super Admin → Companies → Edit → Called: empty)
    await expect(page.getByTestId('signed-in-as')).toContainText(/\bPartner$/)
    // A manager never sees the Managers section (owner only), not even in the Manage area
    await page.getByTestId('gym-manage-toggle').click()
    await expect(page.getByTestId('managers-section')).toHaveCount(0)
  })

  test('S10 coach home + role guard @smoke', async ({ page }) => {
    await loginAs(page, 'gymCoach')
    await expect(page.getByTestId('page-coach')).toBeVisible()
    // Coach profile entry (17 Dec); the screen itself is checked by hand / regression (it needs its SQL)
    await expect(page.getByTestId('my-profile-link')).toBeVisible()
    await expect(page.getByTestId('templates-link')).toBeVisible()
    await page.goto(gymUrl('qagym', '/company'))
    await page.waitForURL(url => url.pathname === '/coach')
    await expect(page.getByTestId('page-coach')).toBeVisible()
  })

  test('S11 coach opens PT client @smoke', async ({ page }) => {
    // A coach must never read memberships (amounts); plan + dates only via rpc('pt_membership_status')
    const membershipReads: string[] = []
    page.on('request', req => { if (req.url().includes('/rest/v1/memberships')) membershipReads.push(req.url()) })

    await loginAs(page, 'gymCoach')
    await page.getByTestId('page-coach').getByText('QA PT', { exact: true }).first().click()
    await page.waitForURL(url => url.pathname.startsWith('/company/client/'))
    const client = page.getByTestId('page-client')
    await expect(client).toBeVisible()
    await expect(client).toContainText('QA PT')
    await expect(client).not.toContainText('₹')
    await expect(client).not.toContainText(/amount paid/i)
    expect(membershipReads, 'coach read the memberships table').toEqual([])
  })

  test('S12 solo coach @smoke', async ({ page }) => {
    await loginAs(page, 'soloOwner')
    await expect(page.getByTestId('page-company')).toBeVisible()
    await expect(page.locator(member('QA Solo Client'))).toBeVisible()
    await page.getByTestId('gym-manage-toggle').click()
    await expect(page.getByTestId('coaches-section')).toHaveCount(0)
  })

  test('S13 dojo owner @smoke', async ({ page }) => {
    await loginAs(page, 'dojoOwner')
    await expect(page.getByTestId('page-company')).toBeVisible()
    await expect(page.getByText(/\bStudents\b/).filter({ visible: true }).first()).toBeVisible()
    await expect(page.locator(member('QA Student'))).toBeVisible()
    await expect(page.getByTestId('signed-in-as').filter({ visible: true })).toContainText(/\bOwner$/)
    await page.goto(gymUrl('qadojo', '/company/batches'))
    await expect(page.getByTestId('page-batches')).toContainText('QA Daily')
    await page.goto(gymUrl('qadojo', '/company/attendance/today'))
    await expect(page.getByTestId('page-attendance-today')).toBeVisible()
    // Class activities: the list loads (prod has no table until the 19 Nov SQL runs there: the "not set up" note)
    await page.goto(gymUrl('qadojo', '/company/activities'))
    await expect(page.getByTestId('page-activities').or(page.getByText("Class activities aren't set up yet"))).toBeVisible()
    await page.goto(gymUrl('qadojo', '/company/absentees'))
    await expect(page.getByTestId('page-absentees').or(page.getByText("Absentee messages aren't set up yet"))).toBeVisible()
    await page.goto(gymUrl('qadojo', '/company/attendance/reports'))
    await expect(page.getByTestId('page-class-reports').or(page.getByText("Class reports aren't set up yet"))).toBeVisible()
    await page.goto(gymUrl('qadojo', '/company/holidays'))
    await expect(page.getByTestId('page-holidays').or(page.getByText("Holidays aren't set up yet"))).toBeVisible()
    // Belt grading: the exams page loads (prod QA Dojo has grading off, so it may show the "not switched on" note)
    await page.goto(gymUrl('qadojo', '/company/grading'))
    await expect(page.getByTestId('page-grading').or(page.getByText("Belt grading isn't switched on"))).toBeVisible()
  })

  test('S14 sensei @smoke', async ({ page }) => {
    await loginAs(page, 'dojoSensei')
    await expect(page.getByTestId('page-coach')).toContainText('QA Daily')
  })

  // Staff attendance (#137): needs QA Dojo's Staff attendance switch ON (Super Admin → Companies → Edit → Staff tools),
  // on prod and dev. Read-only: no check-in is tapped. Opening the board writes only if a QA Dojo branch has no place yet
  // (every branch got one from the 20 Dec SQL), and the fixture would fail that write.
  test('S17 staff attendance: Staff today card + board @smoke', async ({ page }) => {
    await loginAs(page, 'dojoOwner')
    const card = page.getByTestId('staff-today-card')
    await expect(card).toBeVisible()
    await card.click()
    await expect(page.getByTestId('page-staff')).toBeVisible()
    await expect(page.getByTestId('staff-tab-today')).toHaveAttribute('aria-selected', 'true')
  })

  test('S18 staff attendance: I\'m here card @smoke', async ({ page }) => {
    await loginAs(page, 'dojoSensei')
    await expect(page.getByTestId('staff-checkin')).toBeVisible()
    await expect(page.getByTestId('my-month')).toBeVisible()
  })

  test('S15 wrong gym address @smoke', async ({ page }) => {
    // The solo owner's login is real, but not for qagym's address: refused and signed out
    const { id, password } = qaLogin('soloOwner')
    await page.goto(gymUrl('qagym', '/login'))
    await submitLogin(page, id, password)
    await expect(page.getByTestId('login-error')).toBeVisible()
    expect(new URL(page.url()).pathname).not.toBe('/company')
  })

  test('S16 super admin (local only) @smoke', async ({ page }) => {
    const id = process.env.SUPERADMIN_ID
    const password = process.env.SUPERADMIN_PASSWORD
    test.skip(!id || !password, 'SUPERADMIN_ID / SUPERADMIN_PASSWORD not set (local only, never in CI)')
    await page.goto('/login')
    await submitLogin(page, id!, password!)
    await page.waitForURL(url => url.pathname === '/admin', { timeout: 30_000 })
    await expect(page.getByTestId('page-admin')).toBeVisible()
    // Money tab (CoachBoard income per month, read-only)
    await page.getByRole('button', { name: 'Money', exact: true }).click()
    await expect(page.getByTestId('money-tab')).toBeVisible()
    await page.getByRole('button', { name: /^Companies/ }).click()
    // The three QA companies (QA Gym, the solo coach, the dojo): each marked as a test account
    const qaRows = page.locator('[id^="company-"]').filter({ hasText: /\bQA\b/ })
    await expect(qaRows.first()).toBeVisible()
    expect(await qaRows.count()).toBeGreaterThanOrEqual(3)
    for (const row of await qaRows.all()) await expect(row).toContainText('TEST')
  })
})
