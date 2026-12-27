// Payments v1, PR 5: the Money page (rules: scripts/check-money-page.ts). QA Gym and QA Dojo.
// People are made here and archived at the end; their receipts stay (nothing is deleted).
import { readFileSync } from 'node:fs'
import { test, expect, rest, e2eName, myCompanyId, createMember, archiveMember } from './fixtures'
import { closeReceipt, memberAction, todayIST } from './helpers'
import type { Role } from './session'

for (const [role, label] of [['gymOwner', 'QA Gym'], ['dojoOwner', 'QA Dojo']] as [Role, string][]) {
  test(`R73 ${label}: Money page lists a part payment, its balance, its receipt and the CSV`, async ({ as }) => {
    const page = await as(role)
    await page.goto('/company')
    const name = e2eName('money page')
    const id = await createMember(page, await myCompanyId(role), name)
    try {
      const ref = `E2EM${Date.now()}`
      await page.goto(`/company/client/${id}`)
      await expect(page.getByTestId('page-client')).toContainText(name)
      await memberAction(page, 'Take payment')
      const sheet = page.getByTestId('mark-paid-sheet')
      await sheet.getByTestId('pay-amount').fill('4500')
      await sheet.getByTestId('paying-now').fill('3000')
      await sheet.getByTestId('pay-ref').fill(ref)
      await sheet.getByTestId('mark-paid-save').click()
      await closeReceipt(page, '₹3,000 saved')

      await page.goto('/company/money')
      const money = page.getByTestId('page-money')
      await expect(money).toBeVisible({ timeout: 30_000 })
      if (role === 'dojoOwner') await expect(money).toContainText('Grading exam fees are not included')

      // Received = the receipts themselves, to the rupee
      let sum = 0, count = 0
      const [y, m] = todayIST().split('-').map(Number)
      const last = `${todayIST().slice(0, 7)}-${String(new Date(Date.UTC(y, m, 0)).getUTCDate()).padStart(2, '0')}`
      for (let from = 0; ; from += 1000) {
        const { rows, status } = await rest(role).get<{ total: number; currency: string }>(
          `fee_receipts?select=total,currency&voided_at=is.null&issued_on=gte.${todayIST().slice(0, 7)}-01&issued_on=lte.${last}&order=id&limit=1000&offset=${from}`)
        expect(status).toBe(200)
        sum += rows.filter(r => r.currency === 'INR').reduce((s, r) => s + Math.round(Number(r.total) * 100), 0)
        count += rows.length
        if (rows.length < 1000) break
      }
      const inr = (text: string | null) => Math.round(Number((text || '').split(' · ').find(t => t.startsWith('₹'))!.replace(/[₹,]/g, '')) * 100)
      expect(inr(await page.getByTestId('money-received').textContent())).toBe(sum)
      await expect(page.getByTestId('money-count')).toHaveText(`${count} payments`)

      // The balance is under Still due
      const balances = page.getByTestId('money-balances')
      const all = balances.getByRole('button', { name: /^Show all/ })
      if (await all.count()) await all.click()
      await expect(balances.getByTestId('money-balances-row').filter({ hasText: name })).toContainText('₹1,500')

      // Search by reference, then the CSV of what is listed, then the receipt
      await page.getByTestId('money-search').fill(ref.toLowerCase())
      const row = page.getByTestId('money-row')
      await expect(row).toHaveCount(1)
      await expect(row).toContainText(name)
      await expect(row).toContainText('₹3,000')
      const [file] = await Promise.all([page.waitForEvent('download'), page.getByTestId('money-csv').click()])
      expect(file.suggestedFilename()).toBe(`payments-${todayIST().slice(0, 7)}.csv`)
      const csv = readFileSync(await file.path(), 'utf8').trim().split('\n')
      expect(csv).toHaveLength(2)
      expect(csv[1]).toContain(`,3000,INR,UPI,${ref},`)
      await row.getByTestId('money-receipt').click()
      await expect(page.getByTestId('receipt-sheet-no')).toContainText((await row.getAttribute('data-receipt'))!)
    } finally {
      await archiveMember(role, id)
    }
  })
}
