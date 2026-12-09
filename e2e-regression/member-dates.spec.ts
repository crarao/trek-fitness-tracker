// Joined on, date of birth, past members (7 Dec 2026; lib/member-dates.ts,
// supabase/migrations/20261207120000_joined_dob_left.sql). Skipped until that SQL has run on dev.
// Own E2E members only (QA Dojo, QA Gym); archived at the end (past members are created archived). Nothing deleted.
import { test, expect, rest, e2eName, myCompanyId, createMember, callApi, archiveMember } from './fixtures'
import { memberRow } from './helpers'

const columnsThere = async () => (await rest('dojoOwner').get('profiles?select=date_of_birth&limit=1')).status < 400

type Dated = { id: string; joined_on: string | null; date_of_birth: string | null; left_on: string | null; archived_at: string | null; age: number | null }
const datedRow = async (role: 'dojoOwner' | 'gymOwner', id: string) =>
  (await rest(role).get<Dated>(`profiles?select=id,joined_on,date_of_birth,left_on,archived_at,age&id=eq.${id}`)).rows[0]

test.describe.serial('Joined on, date of birth, past members', () => {
  // R45 asks the server for a dojo student without a date of birth on purpose: that 400 is expected
  test.use({ allowedConsoleErrors: /\/api\/create-user\b/ })
  const made: { role: 'dojoOwner' | 'gymOwner'; id: string }[] = []

  test.afterAll(async () => {
    for (const m of made) await archiveMember(m.role, m.id)
  })

  test('R45 dojo: date of birth required; joined on and belt since kept apart; age and "Joined Jun 2022"', async ({ as }) => {
    test.skip(!(await columnsThere()), 'profiles.date_of_birth not on this database yet (run 20261207120000_joined_dob_left.sql)')
    const page = await as('dojoOwner')
    await page.goto('/company')
    const companyId = await myCompanyId('dojoOwner')

    // The server refuses a dojo student with no date of birth
    const missing = await callApi(page, '/api/create-user', {
      no_login: true, full_name: e2eName('no dob'), company_id: companyId, role: 'client', phone: null, date_of_birth: null,
    })
    expect(missing.status).toBe(400)
    expect(String(missing.json.error)).toContain("Enter the student's date of birth")

    // The Add Student form refuses it too, before anything is saved
    await page.getByTestId('add-member-open').click()
    const form = page.getByTestId('add-member-form')
    await form.getByPlaceholder('Full name').fill(e2eName('form no dob'))
    await form.getByTestId('add-member-save').click()
    await expect(form.getByTestId('add-member-message')).toContainText('date of birth')
    await form.getByRole('button', { name: 'Cancel' }).click()

    const name = e2eName('dob student')
    const id = await createMember(page, companyId, name, { date_of_birth: '2017-03-10', joined_on: '2022-06-01' })
    made.push({ role: 'dojoOwner', id })
    const row = await datedRow('dojoOwner', id)
    expect(row.date_of_birth).toBe('2017-03-10')
    expect(row.joined_on).toBe('2022-06-01')
    expect(row.age).toBeGreaterThanOrEqual(9)

    await page.goto(`/company/client/${id}`)
    await expect(page.getByTestId('page-client')).toContainText(name)
    await expect(page.getByTestId('client-meta')).toContainText('Joined Jun 2022')
    await expect(page.getByTestId('profile-age')).toContainText('yrs')
    await expect(page.getByTestId('profile-dob')).toContainText('2017')
  })

  test('R46 past student: created archived with Left on, no fee plan, listed "Left Aug 2024"', async ({ as }) => {
    test.skip(!(await columnsThere()), 'profiles.date_of_birth not on this database yet')
    const page = await as('dojoOwner')
    await page.goto('/company')
    const companyId = await myCompanyId('dojoOwner')

    // Left before joined: refused
    const bad = await callApi(page, '/api/create-user', {
      no_login: true, full_name: e2eName('past bad'), company_id: companyId, role: 'client', phone: null,
      date_of_birth: '2012-05-01', past: true, joined_on: '2024-01-01', left_on: '2023-01-01',
    })
    expect(bad.status).toBe(400)

    const name = e2eName('past student')
    const id = await createMember(page, companyId, name, { date_of_birth: '2012-05-01', past: true, joined_on: '2021-03-01', left_on: '2024-08-15' })
    made.push({ role: 'dojoOwner', id })
    const row = await datedRow('dojoOwner', id)
    expect(row.archived_at).toBeTruthy()
    expect(row.left_on).toBe('2024-08-15')
    expect(row.joined_on).toBe('2021-03-01')
    const ms = await rest('dojoOwner').get(`memberships?select=id&profile_id=eq.${id}`)
    expect(ms.rows).toHaveLength(0)

    await page.reload()
    await page.getByTestId('members-filter-archived').click()
    await expect(memberRow(page, name)).toBeVisible()
    await expect(memberRow(page, name).getByTestId('member-left')).toContainText('Left Aug 2024')
    await expect(page.getByTestId('members-filter-archived')).toBeVisible()

    await page.goto(`/company/client/${id}`)
    await expect(page.getByTestId('client-meta')).toContainText('Joined Mar 2021 · Left Aug 2024')
  })

  test('R47 gym: age only works as before; a member with no joined_on shows the month they were added', async ({ as }) => {
    test.skip(!(await columnsThere()), 'profiles.date_of_birth not on this database yet')
    const page = await as('gymOwner')
    await page.goto('/company')
    const companyId = await myCompanyId('gymOwner')
    const name = e2eName('age only')
    const id = await createMember(page, companyId, name, { date_of_birth: null, age: 34 })
    made.push({ role: 'gymOwner', id })
    const row = await datedRow('gymOwner', id)
    expect(row.date_of_birth).toBeNull()
    expect(row.joined_on).toBeNull()
    expect(row.age).toBe(34)

    await page.goto(`/company/client/${id}`)
    await expect(page.getByTestId('page-client')).toContainText(name)
    const month = new Date(Date.now() + 5.5 * 3600_000).toLocaleDateString('en-IN', { month: 'short', year: 'numeric', timeZone: 'UTC' })
    await expect(page.getByTestId('client-meta')).toContainText(`Joined ${month}`)
    await expect(page.getByTestId('profile-age')).toContainText('34 yrs')
  })
})
