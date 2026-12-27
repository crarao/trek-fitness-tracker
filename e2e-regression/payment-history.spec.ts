// Payments v1, PR 4: payment history on the person's page and voiding a receipt (rules: scripts/check-payments.ts;
// the database function: payments.spec.ts R60). People are made here and archived at the end; receipts stay.
import { test, expect, rest, e2eName, myCompanyId, createMember, archiveMember } from './fixtures'
import { fakeIndianMobile, todayIST } from './helpers'
import type { Role } from './session'
import type { Page } from '@playwright/test'

type Saved = { receipt_id: string; receipt_no: string; membership_ids: string[] }
const day = (n: number) => new Date(Date.parse(todayIST()) + n * 86400_000).toISOString().slice(0, 10)
const pay = async (role: Role, lines: object[], extra: object = {}) => {
  const r = await rest(role).rpc<Saved>('record_payment', { payload: { request_id: crypto.randomUUID(), mode: 'upi', lines, ...extra } })
  expect(r.status, r.error).toBe(200)
  return r.data!
}
const newFee = (profile_id: string, price: number, paying: number, from = 0) =>
  ({ profile_id, plan_type: '1 Month', start_date: day(from), end_date: day(from + 30), price, paying })
const open = async (page: Page, id: string) => {
  await page.goto(`/company/client/${id}`)
  await expect(page.getByTestId('payment-history')).toBeVisible()
}
const row = (page: Page, no: string) => page.locator(`[data-testid="payment-row"][data-receipt="${no}"]`)

for (const [role, label] of [['gymOwner', 'QA Gym'], ['dojoOwner', 'QA Dojo']] as [Role, string][]) {
  test(`R70 ${label}: history, send again, void with and without the period`, async ({ as }) => {
    const page = await as(role)
    await page.goto('/company')
    const id = await createMember(page, await myCompanyId(role), e2eName('history'))
    try {
      const ref = `E2E${Date.now()}`
      const old = await pay(role, [newFee(id, 1000, 1000, -30)], { mode: 'cash' })
      const now = await pay(role, [newFee(id, 4500, 3000)], { mode_ref: ref })
      const rest1500 = await pay(role, [{ membership_id: now.membership_ids[0], paying: 1500 }])
      await open(page, id)
      await expect(page.getByTestId('payment-row')).toHaveCount(3)
      await expect(row(page, now.receipt_no)).toContainText('₹3,000')
      await expect(row(page, now.receipt_no)).toContainText(`UPI · Ref ${ref}`)
      await expect(row(page, old.receipt_no)).toContainText('Cash')

      await row(page, now.receipt_no).getByTestId('payment-receipt').click()
      await expect(page.getByTestId('receipt-sheet-no')).toHaveText(`Receipt ${now.receipt_no}`)
      await page.getByTestId('receipt-done').click()

      // The balance payment: a reason is needed; the period isn't offered (this receipt didn't create it), ₹1,500 is due again
      const sheet = page.getByTestId('void-sheet')
      await row(page, rest1500.receipt_no).getByTestId('payment-void').click()
      await expect(sheet.getByTestId('void-due-again')).toContainText('₹1,500 will be due again')
      await expect(sheet.getByTestId('void-cancel-period')).toHaveCount(0)
      await sheet.getByTestId('void-save').click()
      await expect(sheet.getByTestId('void-problem')).toContainText('Enter a reason')
      await sheet.getByTestId('void-reason').fill('E2E wrong amount')
      await sheet.getByTestId('void-save').click()
      await expect(row(page, rest1500.receipt_no)).toHaveAttribute('data-void', 'true')
      await expect(row(page, rest1500.receipt_no).getByTestId('payment-void-reason')).toContainText('E2E wrong amount')
      await expect(row(page, rest1500.receipt_no).getByTestId('payment-void')).toHaveCount(0)
      await expect(page.getByTestId('client-balance')).toContainText('₹1,500 balance')

      // The first payment, with its period (ticked): the balance goes too and the plan is the older one again
      await row(page, now.receipt_no).getByTestId('payment-void').click()
      await expect(sheet.getByTestId('void-cancel-period')).toBeChecked()
      await expect(sheet.getByTestId('void-due-again')).toHaveCount(0)
      await sheet.getByTestId('void-reason').fill('E2E wrong person')
      await sheet.getByTestId('void-save').click()
      await expect(row(page, now.receipt_no)).toHaveAttribute('data-void', 'true')
      await expect(page.getByTestId('client-balance')).toHaveCount(0)
      const left = (await rest(role).get<{ id: string }>(`memberships?select=id&profile_id=eq.${id}&cancelled_at=is.null`)).rows
      expect(left.map(m => m.id)).toEqual(old.membership_ids)
    } finally {
      await archiveMember(role, id)
    }
  })
}

test('R71 siblings on one receipt; a manager sees the history but can’t void', async ({ as }) => {
  const role: Role = 'dojoOwner'
  const page = await as(role)
  await page.goto('/company')
  const companyId = await myCompanyId(role)
  const guardian = { guardian_name: e2eName('parent'), guardian_phone: fakeIndianMobile(), guardian_relation: 'Mother' }
  const ids: string[] = []
  const gymId = { id: '' }
  try {
    for (const who of ['sister', 'brother']) ids.push(await createMember(page, companyId, e2eName(who), guardian))
    const both = await pay(role, ids.map(id => newFee(id, 1000, 1000)))
    await open(page, ids[0])
    await expect(row(page, both.receipt_no)).toContainText('₹1,000')
    await expect(row(page, both.receipt_no)).toContainText('₹2,000 in all')
    await row(page, both.receipt_no).getByTestId('payment-void').click()
    const sheet = page.getByTestId('void-sheet')
    await expect(sheet).toContainText('all of it is voided')
    await sheet.getByTestId('void-reason').fill('E2E')
    await sheet.getByTestId('void-save').click()
    await expect(row(page, both.receipt_no)).toHaveAttribute('data-void', 'true')
    await open(page, ids[1])
    await expect(row(page, both.receipt_no)).toHaveAttribute('data-void', 'true')

    const owner = await as('gymOwner')
    await owner.goto('/company')
    gymId.id = await createMember(owner, await myCompanyId('gymOwner'), e2eName('manager view'))
    const paid = await pay('gymOwner', [newFee(gymId.id, 700, 700)])
    const manager = await as('gymPartner')
    await open(manager, gymId.id)
    await expect(row(manager, paid.receipt_no)).toContainText('₹700')
    await expect(row(manager, paid.receipt_no).getByTestId('payment-receipt')).toBeVisible()
    await expect(row(manager, paid.receipt_no).getByTestId('payment-void')).toHaveCount(0)
  } finally {
    for (const id of ids) await archiveMember(role, id)
    if (gymId.id) await archiveMember('gymOwner', gymId.id)
  }
})
