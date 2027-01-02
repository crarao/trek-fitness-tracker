// Birthdays card on the dojo home (QA Dojo owner; lib/birthdays.ts, app/birthdays-card.tsx). Own E2E students with a
// birthday today (parent, adult, no phone) and in 3 days. wa.me is never really opened: recorded, then aborted.
import { test, expect, rest, e2eName, myCompanyId, createMember, archiveMember } from './fixtures'
import { todayIST, fakeIndianMobile } from './helpers'

// Born in a leap year, so 29 February is a real date
const bornOn = (offset: number) => {
  const d = new Date(`${todayIST()}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() + offset)
  return `2016-${d.toISOString().slice(5, 10)}`
}

test('R81 birthdays: parent first, adult student, no phone, next 7 days, archived leaves the card', async ({ as }) => {
  const companyId = await myCompanyId('dojoOwner')
  const { rows: branches } = await rest('dojoOwner').get<{ id: string }>('branches?select=id&is_archived=eq.false&limit=1')
  const place = { branch_id: branches[0].id }
  const A = e2eName('bday parent'), B = e2eName('bday adult'), C = e2eName('bday nophone'), D = e2eName('bday soon')
  const parentPhone = fakeIndianMobile(), ownPhone = '8' + parentPhone.slice(1)
  const page = await as('dojoOwner')
  const wa: string[] = []
  await page.context().route('https://wa.me/**', r => { wa.push(decodeURIComponent(r.request().url())); return r.abort() })
  await page.goto('/company')
  const ids = [
    await createMember(page, companyId, A, { ...place, date_of_birth: bornOn(0), guardian_name: 'Priya E2E', guardian_phone: parentPhone, guardian_relation: 'Mother' }),
    await createMember(page, companyId, B, { ...place, date_of_birth: bornOn(0), phone: ownPhone }),
    await createMember(page, companyId, C, { ...place, date_of_birth: bornOn(0) }),
    await createMember(page, companyId, D, { ...place, date_of_birth: bornOn(3), guardian_phone: fakeIndianMobile() }),
  ]
  try {
    await page.reload()
    const card = page.getByTestId('birthdays-card')
    const row = (name: string) => card.locator(`[data-testid="birthday-row"][data-name="${name}"]`)
    await expect(row(A)).toContainText(`turns ${Number(todayIST().slice(0, 4)) - 2016}`)
    await row(A).getByRole('button', { name: `Wish ${A} on WhatsApp` }).click()
    await expect.poll(() => wa.length).toBe(1)
    expect(wa[0]).toContain(parentPhone.slice(-10))
    expect(wa[0]).toContain('Namaste Priya 🙏')
    expect(wa[0]).toContain('Wishing E2E a very happy birthday')
    await expect(row(A).getByLabel('Opened')).toBeVisible()

    await row(B).getByTestId('birthday-wish').click()
    await expect.poll(() => wa.length).toBe(2)
    expect(wa[1]).toContain(ownPhone.slice(-10))
    expect(wa[1]).toContain('Happy birthday, E2E!')

    await expect(row(C)).toContainText('No phone number')
    await expect(row(C).getByTestId('birthday-wish')).toHaveCount(0)
    await expect(row(D)).toHaveCount(0)
    await expect(card.locator(`[data-testid="birthday-soon"][data-name="${D}"]`)).toBeVisible()

    await archiveMember('dojoOwner', ids[0])
    await page.reload()
    await expect(row(C)).toBeVisible()
    await expect(row(A)).toHaveCount(0)
    await expect(row(B).getByLabel('Opened'), 'the tick stays after a refresh').toBeVisible()
  } finally {
    for (const id of ids) await archiveMember('dojoOwner', id)
  }
})
