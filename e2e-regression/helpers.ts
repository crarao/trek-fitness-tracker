// UI steps shared by several regression tests
import type { Locator, Page } from '@playwright/test'
import { expect } from './fixtures'

export const memberRow = (page: Page, name: string) => page.locator(`[data-testid="member-row"][data-name="${name}"]`)

// Owner / partner dashboard → + Add member → name + amount (1 Month, starts today, no login) → Save
export async function addMemberViaUI(page: Page, name: string, amount = '1000') {
  await page.goto('/company')
  await expect(page.getByTestId('page-company')).toBeVisible()
  await page.getByTestId('add-member-open').click()
  const form = page.getByTestId('add-member-form')
  await form.getByPlaceholder('Full name').fill(name)
  await form.getByPlaceholder(/^Amount/).fill(amount)
  await pickTrainingIfAsked(form)
  await form.getByTestId('add-member-save').click()
  await expectFormSaved(form)
  if (Number(amount) > 0) await closeReceipt(page)
  await expect(memberRow(page, name)).toBeVisible()
}

// Gyms with self-training on ask PT / Self-training / Membership only on Add member (required, 24 Nov).
// Pick Membership only (a plain member, as before) when the choice is there.
export async function pickTrainingIfAsked(form: Locator) {
  // The choice appears once the gym's settings have loaded (the lead → member form opens straight away)
  const member = form.getByTestId('training-member')
  if (await member.waitFor({ state: 'visible', timeout: 5_000 }).then(() => true, () => false)) await member.click()
}

// A saved payment opens the receipt sheet (Send on WhatsApp / View / Done). `text` = its title, e.g. "₹1,500 saved"
export async function closeReceipt(page: Page, text = 'saved') {
  const sheet = page.getByTestId('receipt-sheet')
  await expect(sheet.getByRole('status')).toContainText(text, { timeout: 30_000 })
  await sheet.getByTestId('receipt-done').click()
  await expect(sheet).toHaveCount(0)
}

// The Add member form closes on a save; if it doesn't, fail with the form's own message
export async function expectFormSaved(form: Locator) {
  try {
    await expect(form).toBeHidden({ timeout: 30_000 })
  } catch (e) {
    const msg = await form.getByTestId('add-member-message').textContent().catch(() => null)
    throw new Error(`Add member form did not save${msg ? `: ${msg}` : ''}`, { cause: e })
  }
}

// Dashboard row → client page
export async function openMember(page: Page, name: string) {
  await memberRow(page, name).click()
  await page.waitForURL(u => u.pathname.startsWith('/company/client/'))
  await expect(page.getByTestId('page-client')).toContainText(name)
}

// Client page header ⋯ → a menu item (never "Delete")
export async function memberAction(page: Page, item: 'Edit' | 'Archive' | 'Restore' | 'Take payment') {
  await page.getByRole('button', { name: 'Member actions' }).click()
  await page.getByRole('menuitem', { name: item, exact: true }).click()
  // Archive: once profiles.left_on exists a sheet asks "Left on" (default today) → confirm it; before that, a
  // confirm() the fixture accepts and the page goes straight to the dashboard
  if (item === 'Archive') {
    const confirm = page.getByTestId('archive-confirm')
    await Promise.race([
      confirm.waitFor({ timeout: 15_000 }).then(() => confirm.click()),
      page.waitForURL(u => u.pathname === '/company', { timeout: 15_000 }),
    ]).catch(() => { /* the caller's own waitForURL reports a real failure */ })
  }
}

// Today in India (the QA companies are Indian; the browser runs in Asia/Kolkata)
export function todayIST(): string {
  return new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10)
}
export function weekdayIST(): string {
  return ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][new Date(Date.now() + 5.5 * 3600_000).getUTCDay()]
}

// A 10-digit Indian mobile number nobody has (only ever saved in dev, never messaged)
export function fakeIndianMobile(): string {
  return '9' + String(Date.now()).slice(-9)
}
