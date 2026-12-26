// Log out ends the login on this device only (#141). Two fresh logins of the QA solo coach stand for two phones.
import { devices } from '@playwright/test'
import { test, expect } from './fixtures'
import { checkTarget } from './target'
import { loginPath, ROLE_HOME } from './session'
import { qaLogin, submitLogin } from '../e2e/fixtures'

test('R72 logging out on one phone leaves the other phone logged in', async ({ browser }) => {
  const role = 'soloOwner' as const
  const { id, password } = qaLogin(role)
  const phone = async () => {
    const context = await browser.newContext({ ...devices['Pixel 7'], baseURL: checkTarget().baseUrl, timezoneId: 'Asia/Kolkata' })
    const page = await context.newPage()
    await page.goto(loginPath(role))
    await submitLogin(page, id, password)
    await page.waitForURL(u => u.pathname === ROLE_HOME[role])
    return page
  }
  const first = await phone()
  const second = await phone()

  const ended = first.waitForResponse(r => r.url().includes('/auth/v1/logout'))
  await first.goto('/company/leads')
  await first.getByTestId('page-nav').getByRole('button', { name: 'Log out' }).click()
  expect((await ended).url()).toContain('scope=local')
  await first.waitForURL(u => u.pathname === '/login')
  // This phone is really logged out
  await first.goto('/company')
  await first.waitForURL(u => u.pathname === '/login')

  // The other one still is logged in: Supabase Auth is asked on every page load (proxy.ts)
  await second.goto('/company/leads')
  await expect(second.getByTestId('page-leads')).toBeVisible()
  await first.context().close()
  await second.context().close()
})
