// Payments v1, PR 3: the receipt after a payment, its public page and PDF, and the receipt settings
// (rules: scripts/check-receipts.ts). QA Gym and QA Dojo. People are made here and archived at the end; receipts stay.
import { test, expect, rest, e2eName, myCompanyId, createMember, archiveMember } from './fixtures'
import { fakeIndianMobile, memberAction, todayIST } from './helpers'
import { checkTarget } from './target'
import type { Role } from './session'
import type { Page } from '@playwright/test'

// Without a login, as a parent opens it
const openLoggedOut = async (path: string) => {
  const bypass = process.env.E2E_VERCEL_BYPASS
  const res = await fetch(new URL(path, checkTarget().baseUrl), { headers: bypass ? { 'x-vercel-protection-bypass': bypass } : {} })
  return { status: res.status, html: await res.text() }
}
const takePayment = async (page: Page, id: string, name: string, amount: string, paying: string) => {
  await page.goto(`/company/client/${id}`)
  await expect(page.getByTestId('page-client')).toContainText(name)
  await memberAction(page, 'Take payment')
  const sheet = page.getByTestId('mark-paid-sheet')
  await sheet.getByTestId('pay-amount').first().fill(amount)
  await sheet.getByTestId('paying-now').first().fill(paying)
  await sheet.getByTestId('mark-paid-save').click()
  const receipt = page.getByTestId('receipt-sheet')
  await expect(receipt).toBeVisible({ timeout: 30_000 })
  const no = (await receipt.getByTestId('receipt-sheet-no').textContent())!.replace('Receipt ', '')
  const path = (await receipt.getByTestId('receipt-view').getAttribute('href'))!
  const wa = new URL((await receipt.getByTestId('receipt-whatsapp').getAttribute('href'))!)
  return { receipt, no, path, wa }
}

test('R67 QA Gym: receipt to the member, public page, PDF, void', async ({ as }) => {
  const role: Role = 'gymOwner'
  const page = await as(role)
  await page.goto('/company')
  const name = e2eName('receipt')
  const phone = fakeIndianMobile()
  const id = await createMember(page, await myCompanyId(role), name, { phone })
  try {
    const { receipt, no, path, wa } = await takePayment(page, id, name, '4500', '3000')
    expect(wa.pathname, 'their own phone').toBe(`/91${phone.slice(-10)}`)
    const text = wa.searchParams.get('text')!
    expect(text).toContain(`Receipt ${no} · ₹3,000 received for E2E (`)
    expect(text).toContain(`${new URL(page.url()).origin}${path}`)
    await expect(receipt.getByTestId('receipt-to')).not.toContainText('parent')

    const open = await openLoggedOut(path)
    expect(open.status).toBe(200)
    expect(open.html).toContain(no)
    expect(open.html, 'noindex').toMatch(/<meta name="robots" content="noindex/)
    expect(open.html, 'no phone number anywhere on the page').not.toContain(phone.slice(-10))
    // One character changed = no receipt
    const wrong = await openLoggedOut(path.slice(0, -1) + (path.endsWith('a') ? 'b' : 'a'))
    expect(wrong.status).toBe(404)
    expect(wrong.html).not.toContain(no)

    await page.goto(path)
    const card = page.getByTestId('page-receipt')
    await expect(card.getByTestId('receipt-no')).toHaveText(no)
    await expect(card.getByTestId('receipt-payer')).toHaveText(name)
    await expect(card.getByTestId('receipt-line')).toHaveCount(1)
    await expect(card.getByTestId('receipt-total')).toHaveText('₹3,000')
    await expect(card.getByTestId('receipt-due')).toContainText('₹1,500')
    await expect(card).toContainText('Member')
    await expect(card).not.toContainText(/student|parent/i)
    const [file] = await Promise.all([page.waitForEvent('download'), page.getByTestId('receipt-pdf').click()])
    expect(file.suggestedFilename()).toBe(`Receipt ${no.replace(/\//g, '-')}.pdf`)

    const { rows } = await rest(role).get<{ id: string }>(`fee_receipts?select=id&receipt_no=eq.${encodeURIComponent(no)}`)
    const voided = await rest(role).rpc('void_receipt', { p_receipt_id: rows[0].id, p_reason: 'E2E test', p_cancel_period: true })
    expect(voided.status, voided.error).toBe(200)
    await page.goto(path)
    await expect(card.getByTestId('receipt-void')).toContainText('VOID')
    await expect(card.getByTestId('receipt-due')).toHaveCount(0)
    await expect(card, 'the reason stays inside').not.toContainText('E2E test')
  } finally {
    await archiveMember(role, id)
  }
})

test('R68 QA Dojo: two siblings, one receipt, sent to the parent', async ({ as }) => {
  const role: Role = 'dojoOwner'
  const page = await as(role)
  await page.goto('/company')
  const companyId = await myCompanyId(role)
  const guardian = { guardian_name: e2eName('parent'), guardian_phone: fakeIndianMobile(), guardian_relation: 'Mother' }
  const names = [e2eName('sister'), e2eName('brother')]
  const ids: string[] = []
  try {
    for (const name of names) ids.push(await createMember(page, companyId, name, guardian))
    const day = (n: number) => new Date(Date.parse(todayIST()) + n * 86400_000).toISOString().slice(0, 10)
    const r = await rest(role).rpc('record_payment', { payload: { request_id: crypto.randomUUID(), mode: 'cash', lines: ids.map(profile_id =>
      ({ profile_id, plan_type: '1 Month', start_date: day(-27), end_date: day(3), price: 1000, paying: 1000 })) } })
    expect(r.status, r.error).toBe(200)

    const { receipt, path, wa } = await takePayment(page, ids[0], names[0], '1000', '1000')
    expect(wa.pathname).toBe(`/91${guardian.guardian_phone.slice(-10)}`)
    await expect(receipt.getByTestId('receipt-to')).toContainText('(parent)')
    await page.goto(path)
    const card = page.getByTestId('page-receipt')
    await expect(card.getByTestId('receipt-line')).toHaveCount(2)
    for (const name of names) await expect(card).toContainText(name)
    await expect(card.getByTestId('receipt-payer')).toHaveText(guardian.guardian_name)
    await expect(card.getByTestId('receipt-total')).toHaveText('₹2,000')
    await expect(card.getByTestId('receipt-due')).toHaveCount(0)
    await expect(card).toContainText('Student')
  } finally {
    for (const id of ids) await archiveMember(role, id)
  }
})

test('R69 receipt settings: address saved, prefix fixed after the first receipt, managers can’t open them', async ({ as }) => {
  const role: Role = 'gymOwner'
  const page = await as(role)
  await page.goto('/company')
  const companyId = await myCompanyId(role)
  const now = async () => (await rest(role).get<{ receipt_prefix: string | null; receipt_address: string | null }>(
    `companies?select=receipt_prefix,receipt_address&id=eq.${companyId}`)).rows[0]
  const before = await now()
  const openSettings = async (p: Page) => {
    await p.goto('/company')
    await p.getByTestId('gym-menu-open').click()
    await p.getByTestId('menu-settings').click()
  }
  try {
    await openSettings(page)
    // This year already has receipts in QA Gym (the other payment tests)
    await expect(page.getByTestId('receipt-prefix')).toBeDisabled()
    await page.getByTestId('receipt-address-input').fill('12 Test Road\nJubilee Hills')
    await page.getByTestId('receipt-settings-save').click()
    await expect(page.getByTestId('receipt-settings')).toContainText('Saved ✓')
    expect((await now()).receipt_address).toBe('12 Test Road\nJubilee Hills')
    // The message goes by itself, and Settings can be left
    await expect(page.getByTestId('receipt-settings')).not.toContainText('Saved ✓', { timeout: 10_000 })
    await page.getByTestId('settings-done').click()
    await expect(page.getByTestId('settings-panel')).toHaveCount(0)
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBeLessThan(50)
    const change = await rest(role).patch(`companies?id=eq.${companyId}`, { receipt_prefix: 'E2EX' })
    expect(change.status, 'the database refuses a new prefix').toBeGreaterThanOrEqual(400)
    expect((await now()).receipt_prefix).toBe(before.receipt_prefix)

    const manager = await as('gymPartner')
    await openSettings(manager)
    await expect(manager.getByRole('button', { name: 'Update Password' })).toBeVisible()
    await expect(manager.getByTestId('receipt-settings')).toHaveCount(0)
  } finally {
    await rest(role).patch(`companies?id=eq.${companyId}`, { receipt_address: before.receipt_address })
  }
})
