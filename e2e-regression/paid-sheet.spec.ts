// Payments v1, PR 2: the Paid sheet, balances, Not paid yet and revenue from receipts, on the screens
// (rules: scripts/check-payments.ts; the database functions: payments.spec.ts). QA Gym and QA Dojo.
// People are made here and archived at the end; their receipts stay (nothing is deleted).
import { test, expect, rest, e2eName, myCompanyId, createMember, archiveMember } from './fixtures'
import { addMemberViaUI, closeReceipt, expectFormSaved, fakeIndianMobile, memberAction, memberRow, pickTrainingIfAsked, todayIST } from './helpers'
import type { Role } from './session'
import type { Page } from '@playwright/test'

type Line = { amount: number; membership_id: string; receipt_id: string; fee_receipts: { mode: string; mode_ref: string | null; issued_on: string; total: number } }
const linesOf = async (role: Role, id: string) =>
  (await rest(role).get<Line>(`fee_payments?select=amount,membership_id,receipt_id,fee_receipts!inner(mode,mode_ref,issued_on,total)&profile_id=eq.${id}&order=created_at.asc`)).rows
const periodsOf = async (role: Role, id: string) =>
  (await rest(role).get<{ id: string; amount_paid: number }>(`memberships?select=id,amount_paid&profile_id=eq.${id}`)).rows
const sheetOf = (page: Page) => page.getByTestId('mark-paid-sheet')
const saved = closeReceipt
const openClient = async (page: Page, id: string, name: string) => {
  await page.goto(`/company/client/${id}`)
  await expect(page.getByTestId('page-client')).toContainText(name)
}

for (const [role, label] of [['gymOwner', 'QA Gym'], ['dojoOwner', 'QA Dojo']] as [Role, string][]) {
  test(`R63 ${label}: part payment, the balance, a used reference, a double tap`, async ({ as }) => {
    const page = await as(role)
    await page.goto('/company')
    const name = e2eName('paid sheet')
    const id = await createMember(page, await myCompanyId(role), name)
    try {
      const ref = `E2E${Date.now()}`
      await openClient(page, id, name)
      await memberAction(page, 'Take payment')
      const sheet = sheetOf(page)
      await sheet.getByTestId('pay-amount').fill('4500')
      await expect(sheet.getByTestId('paying-now')).toHaveValue('4500') // follows the amount
      await expect(sheet.getByTestId('pay-mode-upi')).toHaveAttribute('aria-pressed', 'true')

      // More than the amount: refused before anything is sent
      await sheet.getByTestId('paying-now').fill('4501')
      await sheet.getByTestId('mark-paid-save').click()
      await expect(sheet.getByTestId('pay-problem')).toContainText('more than what is due')

      await sheet.getByTestId('paying-now').fill('3000')
      await expect(sheet.getByTestId('pay-stays-due')).toContainText('₹1,500 stays due')
      await sheet.getByTestId('pay-ref').fill(ref)
      await sheet.getByTestId('mark-paid-save').dblclick()
      await saved(page, '₹3,000 saved')
      expect((await periodsOf(role, id)).map(p => Number(p.amount_paid)), 'one period, full price').toEqual([4500])
      expect(await linesOf(role, id)).toMatchObject([{ amount: 3000, fee_receipts: { mode: 'upi', mode_ref: ref, issued_on: todayIST() } }])

      // The balance: only what is left, and the reference is recognised in small letters with spaces
      const chip = page.getByTestId('client-balance')
      await expect(chip).toContainText('₹1,500 balance')
      await chip.click()
      await expect(sheet.getByTestId('paying-now')).toHaveValue('1500')
      await sheet.getByTestId('paying-now').fill('1501')
      await sheet.getByTestId('mark-paid-save').click()
      await expect(sheet.getByTestId('pay-problem')).toContainText('more than what is due')
      await sheet.getByTestId('paying-now').fill('1500')
      await sheet.getByTestId('pay-ref').fill(`${ref.slice(0, 4).toLowerCase()} ${ref.slice(4)}`)
      await sheet.getByTestId('mark-paid-save').click()
      await expect(sheet.getByTestId('pay-ref-used')).toContainText('This reference is already on receipt')
      expect((await linesOf(role, id)).length, 'nothing saved yet').toBe(1)
      await sheet.getByTestId('mark-paid-anyway').click()
      await saved(page, '₹1,500 saved')
      await expect(chip).toHaveCount(0)
      expect((await linesOf(role, id)).map(l => Number(l.amount))).toEqual([3000, 1500])
      expect((await periodsOf(role, id)).length).toBe(1)

      // Correct current: the amount is locked once a payment is recorded
      await memberAction(page, 'Edit')
      const panel = page.getByTestId('edit-member-panel')
      await panel.getByRole('tab', { name: 'Correct current' }).click()
      await expect(panel.getByLabel('Amount', { exact: true })).toBeDisabled()
    } finally {
      await archiveMember(role, id)
    }
  })
}

test('R64 brother and sister on one receipt, the balance in Fees to collect', async ({ as }) => {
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
    // Both fees end today: first in Fees to collect, which shows three rows
    const r = await rest(role).rpc('record_payment', { payload: { request_id: crypto.randomUUID(), mode: 'cash', lines: ids.map(profile_id =>
      ({ profile_id, plan_type: '1 Month', start_date: day(-30), end_date: day(0), price: 1000, paying: 1000 })) } })
    expect(r.status, r.error).toBe(200)

    // One reminder to the parent names both children and the total (WhatsApp is never really opened)
    const wa: string[] = []
    await page.context().route('https://wa.me/**', r => { wa.push(r.request().url()); return r.abort() })
    await page.goto('/company')
    const due = page.getByRole('button', { name: `WhatsApp ${guardian.guardian_name}` })
    await due.click()
    await expect.poll(() => wa.length).toBe(1)
    const text = new URL(wa[0]).searchParams.get('text') || ''
    for (const part of [...names, '₹2,000']) expect(text).toContain(part)

    await openClient(page, ids[0], names[0])
    await memberAction(page, 'Take payment')
    const sheet = sheetOf(page)
    await expect(sheet).toContainText(names[1])
    await sheet.getByTestId('paying-now').nth(1).fill('600')
    await expect(sheet.getByTestId('mark-paid-save')).toContainText('₹1,600')
    await sheet.getByTestId('pay-mode-cash').click()
    await expect(sheet.getByTestId('pay-ref')).toHaveCount(0)
    await sheet.getByTestId('mark-paid-save').click()
    await saved(page, '₹1,600 saved')
    const [a, b] = [(await linesOf(role, ids[0])).at(-1)!, (await linesOf(role, ids[1])).at(-1)!]
    expect(b.receipt_id).toBe(a.receipt_id)
    expect([Number(a.amount), Number(b.amount), Number(a.fee_receipts.total)]).toEqual([1000, 600, 1600])

    await page.goto('/company')
    const balances = page.getByTestId('fees-balances')
    await expect(balances).toBeVisible()
    const more = balances.getByRole('button', { name: /^\+ \d+ more$/ })
    if (await more.count()) await more.click()
    const row = balances.locator(`[data-testid="balance-row"][data-name="${names[1]}"]`)
    await expect(row).toContainText('₹400 balance')
    await row.getByTestId('balance-collect').click()
    await expect(sheet.getByTestId('paying-now')).toHaveValue('400')
    await sheet.getByTestId('mark-paid-save').click()
    await saved(page, '₹400 saved')
    await expect(row).toHaveCount(0)
  } finally {
    for (const id of ids) await archiveMember(role, id)
  }
})

test('R65 Not paid yet on Add member: full fee due, no receipt', async ({ as }) => {
  const role: Role = 'gymOwner'
  const page = await as(role)
  const name = e2eName('not paid')
  await page.goto('/company')
  await expect(page.getByTestId('page-company')).toBeVisible()
  await page.getByTestId('add-member-open').click()
  const form = page.getByTestId('add-member-form')
  await form.getByPlaceholder('Full name').fill(name)
  await form.getByPlaceholder(/^Amount/).fill('2500')
  await form.getByTestId('add-not-paid').click()
  await pickTrainingIfAsked(form)
  await form.getByTestId('add-member-save').click()
  await expectFormSaved(form)
  const id = (await rest(role).get<{ id: string }>(`profiles?select=id&full_name=eq.${encodeURIComponent(name)}`)).rows[0].id
  try {
    await expect(memberRow(page, name).getByTestId('row-balance')).toBeVisible()
    expect((await periodsOf(role, id)).map(p => Number(p.amount_paid))).toEqual([2500])
    expect(await linesOf(role, id)).toEqual([])
    await openClient(page, id, name)
    await expect(page.getByTestId('client-balance')).toContainText('₹2,500 balance')
  } finally {
    await archiveMember(role, id)
  }
})

test('R66 revenue: home and monthly report equal the receipts, to the rupee', async ({ as }) => {
  const role: Role = 'gymOwner'
  const page = await as(role)
  const name = e2eName('revenue')
  await addMemberViaUI(page, name, '1234') // paid in full on the Add form
  const id = (await rest(role).get<{ id: string }>(`profiles?select=id&full_name=eq.${encodeURIComponent(name)}`)).rows[0].id
  try {
    expect(await linesOf(role, id)).toMatchObject([{ amount: 1234, fee_receipts: { mode: 'upi', issued_on: todayIST() } }])
    // Added up here from the receipts themselves: the whole month, like the app (fees from before receipts are dated by
    // their period's start, which can be later this month)
    const [y, m] = todayIST().split('-').map(Number)
    const monthEnd = new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10)
    const total = async () => {
      let sum = 0
      for (let from = 0; ; from += 1000) {
        const { rows, status } = await rest(role).get<{ total: number }>(
          `fee_receipts?select=total&voided_at=is.null&currency=eq.INR&issued_on=gte.${todayIST().slice(0, 7)}-01&issued_on=lte.${monthEnd}&order=id&limit=1000&offset=${from}`)
        expect(status).toBe(200)
        sum += rows.reduce((s, r) => s + Number(r.total), 0)
        if (rows.length < 1000) return `₹${Math.round(sum).toLocaleString('en-IN')}`
      }
    }
    const inr = (text: string | null) => (text || '').split(' · ').find(t => t.startsWith('₹'))
    const home = async () => { await page.goto('/company'); const card = page.getByTestId('month-card'); await expect(card).toHaveAttribute('title', /₹/); return card.getAttribute('title') }
    expect(inr(await home())).toBe(await total())

    // Archived people's payments still count
    await archiveMember(role, id)
    expect(inr(await home())).toBe(await total())

    const co = (await rest(role).get<{ membership_reports_enabled: boolean }>(`companies?select=membership_reports_enabled&id=eq.${await myCompanyId(role)}`)).rows[0]
    test.info().annotations.push({ type: 'membership report', description: String(co.membership_reports_enabled) })
    if (!co.membership_reports_enabled) return // the report has no fees section then
    await page.goto('/company/reports')
    await page.locator('#report-month').selectOption(todayIST().slice(0, 7))
    await expect(page.getByTestId('gym-report-collected')).toContainText('₹')
    expect(inr(await page.getByTestId('gym-report-collected').textContent())).toBe(await total())
  } finally {
    await archiveMember(role, id)
  }
})
