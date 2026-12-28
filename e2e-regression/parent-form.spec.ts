// Parent form (ROADMAP #146, step 1): the dojo's link, the public form, a family sent and waiting, on / off.
// The QA Dojo keeps one link; the forms sent here are "E2E …" rows that wait (only the server can change them).
import { test, expect, rest, e2eName } from './fixtures'
import { fakeIndianMobile } from './helpers'

type Link = { id: string; code: string; is_on: boolean }
const currentLink = async () => (await rest('dojoOwner').get<Link>('join_links?select=id,code,is_on&replaced_at=is.null')).rows[0]

test.describe.serial('Parent form', () => {
  // A closed link answers 410 to a form sent anyway (the test's own attempt)
  test.use({ allowedConsoleErrors: /status of 410/ })

  test('R76 a parent sends two children from the link; the dojo sees them waiting; closed = nothing gets in', async ({ as, page }) => {
    test.skip((await rest('dojoOwner').get('join_links?select=id&limit=1')).status >= 400, 'Parent form SQL not run on dev yet')
    const owner = await as('dojoOwner')
    await owner.goto('/company/parent-form')
    await expect(owner.getByTestId('page-parent-form')).toBeVisible()
    let link = await currentLink()
    if (!link) await owner.getByTestId('make-link').click()
    else if (!link.is_on) await owner.getByRole('switch', { name: 'Parent form open' }).click()
    await expect(owner.getByTestId('link-state')).toContainText('open')
    link = await currentLink()
    await expect(owner.getByTestId('join-link')).toContainText(`/join/${link.code}`)
    await expect(owner.getByRole('img', { name: 'QR code of the parent form' })).toBeVisible()

    // The parent: no login
    const one = e2eName('child'), two = e2eName('child')
    await page.goto(`/join/${link.code}`)
    await expect(page.getByTestId('page-join')).toBeVisible()
    await page.getByRole('button', { name: '+ Add another child' }).click()
    for (const [i, name] of [one, two].entries()) {
      const s = page.getByTestId('join-student').nth(i)
      await s.getByLabel('Full name').fill(name)
      await s.getByLabel('Date of birth').fill('2017-05-04')
      await s.getByLabel('None').check()
      await s.getByRole('button', { name: 'No, new' }).click()
    }
    await page.getByLabel('Your name').fill('E2E Parent')
    await page.getByRole('button', { name: 'Mother' }).click()
    await page.getByLabel('WhatsApp number').fill(fakeIndianMobile())
    await page.getByRole('button', { name: 'Send to the dojo' }).click()
    await expect(page.getByRole('alert').filter({ hasText: 'Tick the box' })).toBeVisible()
    await page.getByLabel(/I am the parent or guardian/).check()
    await page.getByRole('button', { name: 'Send to the dojo' }).click()
    await expect(page.getByTestId('page-join-sent')).toContainText(`${one} and ${two}`)

    await owner.reload()
    await expect(owner.getByTestId('waiting-forms')).toContainText(one)
    await expect(owner.getByTestId('waiting-forms')).toContainText(two)
    // Not a student, and not visible to a sensei
    expect((await rest('dojoOwner').get(`profiles?select=id&full_name=eq.${encodeURIComponent(one)}`)).rows).toEqual([])
    expect((await rest('dojoSensei').get('join_requests?select=id')).rows).toEqual([])
    expect((await rest('gymOwner').get('join_requests?select=id')).rows).toEqual([])

    // Closed: the page and the server both refuse; opened again, the same link works
    await owner.getByRole('switch', { name: 'Parent form open' }).click()
    await expect(owner.getByTestId('link-state')).toContainText('closed')
    const status = await page.evaluate(async code => (await fetch('/api/join', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code, form_id: crypto.randomUUID() }) })).status, link.code)
    expect(status).toBe(410)
    await page.goto(`/join/${link.code}`)
    await expect(page.getByTestId('page-join-closed')).toBeVisible()
    await owner.getByRole('switch', { name: 'Parent form open' }).click()
    await expect(owner.getByTestId('link-state')).toContainText('open')
    expect((await currentLink()).code).toBe(link.code)
  })
})
