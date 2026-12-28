// Parent form (ROADMAP #146): the dojo's link, the public form, a family sent and waiting, on / off (R76); decline,
// put back, approve, "already in your list" (R77). The QA Dojo keeps one link; the forms sent here are "E2E …" rows,
// declined at the end (a dojo may have 300 waiting). Never touches a form that isn't named "E2E …".
import type { Page } from '@playwright/test'
import { test, expect, rest, e2eName, callApi, myCompanyId } from './fixtures'
import { fakeIndianMobile } from './helpers'

type Link = { id: string; code: string; is_on: boolean }
const currentLink = async () => (await rest('dojoOwner').get<Link>('join_links?select=id,code,is_on&replaced_at=is.null')).rows[0]

// Every "E2E …" form still waiting → declined, through the app's own API
async function declineLeftovers(owner: Page) {
  const { rows } = await rest('dojoOwner').get<{ id: string }>('join_requests?select=id&status=eq.waiting&full_name=like.E2E%20*')
  for (const r of rows) await callApi(owner, '/api/parent-form', { action: 'decline', id: r.id })
}

// A child sent from the public form's API, as a parent would
async function sendForm(page: Page, code: string, name: string, phone: string, dob: string) {
  const res = await callApi(page, '/api/join', {
    code, form_id: crypto.randomUUID(), for_self: false, guardian_name: 'E2E Parent', guardian_relation: 'Mother',
    phone_country: 'IN', phone, consent: true,
    students: [{ full_name: name, date_of_birth: dob, medical_none: true, already_training: false }],
  })
  expect(res.status, JSON.stringify(res.json)).toBe(200)
}

test.describe.serial('Parent form', () => {
  // A closed link answers 410 to a form sent anyway (the test's own attempt)
  // (R77: 409 = a form that was already handled, tried again on purpose)
  test.use({ allowedConsoleErrors: /status of (410|409)/ })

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
    // Naming another company changes nothing there: only super admin may (the answer is this dojo's own link)
    const other = await callApi(owner, '/api/parent-form', { action: 'on', company_id: await myCompanyId('gymOwner') })
    expect((other.json as { link: { code: string } }).link.code).toBe(link.code)
    await declineLeftovers(owner)
  })

  test('R77 the dojo declines, puts back and adds a parent\'s form; one form = one student; sent again = "already in your list"', async ({ as }) => {
    test.skip((await rest('dojoOwner').get('join_requests?select=id&limit=1')).status >= 400, 'Parent form SQL not run on dev yet')
    const owner = await as('dojoOwner')
    await owner.goto('/company/parent-form')
    await expect(owner.getByTestId('page-parent-form')).toBeVisible()
    const link = await currentLink()
    const name = e2eName('form'), phone = fakeIndianMobile()
    // Every test name starts with "E2E", so to the app they share a first name: a birthday per run keeps earlier runs'
    // students from looking like this child (any day in 1980–2019), and the checks below look for this child's name
    const dob = new Date(Date.UTC(1980, 0, 1 + Math.floor(Math.random() * 14600))).toISOString().slice(0, 10)
    await sendForm(owner, link.code, name, phone, dob)

    await owner.goto('/company')
    await owner.getByTestId('forms-waiting').click()
    const card = owner.locator(`[data-testid="waiting-form"][data-name="${name}"]`)
    await card.getByRole('button').first().click()
    await expect(card.getByTestId('decline-form')).toBeVisible()
    const listed = card.getByTestId('already-listed').filter({ hasText: name })
    await expect(listed).toHaveCount(0)
    await card.getByTestId('decline-form').click()
    await card.getByTestId('decline-yes').click()
    await expect(card).toHaveCount(0)
    await owner.getByTestId('show-declined').click()
    await owner.locator(`[data-testid="declined-form"][data-name="${name}"]`).getByRole('button', { name: 'Put back' }).click()

    // Check and add: Add Student is filled in; saving it is the approval
    await expect(card).toBeVisible()
    if (await card.getByTestId('approve-form').count() === 0) await card.getByRole('button').first().click()
    await card.getByTestId('approve-form').click()
    const form = owner.getByTestId('add-member-form')
    await expect(form.getByTestId('from-form')).toContainText('New to the dojo')
    await expect(form.getByPlaceholder('Full name')).toHaveValue(name)
    await expect(form.getByLabel('Parent phone')).toHaveValue(phone)
    await form.getByPlaceholder(/^Amount/).fill('1200')
    await form.getByTestId('add-not-paid').click()
    await form.getByTestId('add-member-save').click()
    await expect(owner.getByTestId('form-added')).toContainText(name)
    await expect(owner.getByTestId('form-added-whatsapp')).toHaveAttribute('href', new RegExp(`wa\\.me/91${phone}`))

    const db = rest('dojoOwner')
    const [saved] = (await db.get<{ id: string; status: string; profile_id: string }>(`join_requests?select=id,status,profile_id&full_name=eq.${encodeURIComponent(name)}`)).rows
    const students = async () => (await db.get<{ id: string }>(`profiles?select=id&full_name=eq.${encodeURIComponent(name)}`)).rows
    expect(saved.status).toBe('approved')
    expect((await students()).map(s => s.id)).toEqual([saved.profile_id])

    // The same form again: refused, and no second student
    const again = await callApi(owner, '/api/create-user', { no_login: true, full_name: name, company_id: await myCompanyId('dojoOwner'),
      role: 'client', date_of_birth: dob, join_request_id: saved.id })
    expect(again.status).toBe(409)
    expect(await students()).toHaveLength(1)

    // The parent sends it once more: the dojo is warned, the parent isn't told
    await sendForm(owner, link.code, name, phone, dob)
    await owner.goto('/company/parent-form')
    await expect(card).toContainText('already in your list')
    await card.getByRole('button').first().click()
    await expect(listed).toHaveCount(1)
    await declineLeftovers(owner)
  })
})
