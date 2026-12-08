// Gym monthly report (#126, 8 Dec) on Monthly reports, QA Gym. An E2E PT member gets a session today and one last
// month, added straight through Supabase as the owner. Checks: the current month is live ("So far") and never saved;
// last month is saved the first time it's opened and read back from the saved copy after; a session added later
// for last month doesn't change the saved numbers until Recalculate; the PDF downloads; a coach can't open the page
// or read saved reports. Skipped until supabase/migrations/20261208150000_monthly_reports.sql has run on dev.
import { test, expect, rest, e2eName, myCompanyId, createMember, archiveMember } from './fixtures'
import { todayIST } from './helpers'

const prevMonth = (month: string) => {
  const [y, m] = month.split('-').map(Number)
  return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, '0')}`
}
const tableThere = async () => (await rest('gymOwner').get('monthly_reports?select=id&limit=1')).status === 200

test('R50 gym report: live month not saved, last month saved once, Recalculate, PDF', async ({ as }) => {
  test.skip(!(await tableThere()), 'monthly_reports not on this database yet (run 20261208150000_monthly_reports.sql)')
  const name = e2eName('gym report')
  const owner = await as('gymOwner')
  await owner.goto('/company')
  const companyId = await myCompanyId('gymOwner')
  const id = await createMember(owner, companyId, name, { client_type: 'pt' })
  const ownerRest = rest('gymOwner')
  try {
    const today = todayIST()
    const thisMonth = today.slice(0, 7)
    const lastMonth = prevMonth(thisMonth)
    for (const session_date of [today, `${lastMonth}-10`]) {
      const r = await ownerRest.post('logged_sessions', { client_id: id, session_date, duration_minutes: 45, notes: name, logged_by: ownerRest.userId })
      expect(r.status, `adding the ${session_date} session`).toBe(201)
    }

    // Current month: live, nothing saved
    await owner.goto('/company/reports')
    await expect(owner.getByTestId('page-reports')).toBeVisible()
    await owner.locator('#report-month').selectOption(thisMonth)
    await expect(owner.getByTestId('gym-report-status')).toHaveText('So far — updates live')
    await expect(owner.getByTestId('gym-report-tile-sessions')).toBeVisible()
    const current = await ownerRest.get(`monthly_reports?select=id&company_id=eq.${companyId}&month=eq.${thisMonth}-01`)
    expect(current.rows.length, 'the current month is never saved').toBe(0)

    // Last month: saved (now or by an earlier run), then read back from the saved copy
    await owner.locator('#report-month').selectOption(lastMonth)
    await expect(owner.getByTestId('gym-report-status')).toHaveText(/^Saved on /)
    expect((await ownerRest.get(`monthly_reports?select=id&company_id=eq.${companyId}&month=eq.${lastMonth}-01`)).rows.length).toBe(1)
    // An earlier run may have saved it before this run's session: recalculate once so it's up to date
    await owner.getByTestId('gym-report-recalc').click()
    await owner.getByTestId('gym-report-recalc-confirm').click()
    await expect(owner.getByRole('status').filter({ hasText: 'Recalculated' })).toBeVisible()
    const saved = await ownerRest.get<{ generated_at: string }>(`monthly_reports?select=generated_at&company_id=eq.${companyId}&month=eq.${lastMonth}-01`)
    const before = await owner.getByTestId('gym-report-value-sessions').innerText()

    // A backdated session: the saved numbers don't move until Recalculate
    const late = await ownerRest.post('logged_sessions', { client_id: id, session_date: `${lastMonth}-12`, duration_minutes: 30, notes: name, logged_by: ownerRest.userId })
    expect(late.status).toBe(201)
    await owner.reload()
    await owner.locator('#report-month').selectOption(lastMonth)
    await expect(owner.getByTestId('gym-report-status')).toHaveText(/^Saved on /)
    await expect(owner.getByTestId('gym-report-value-sessions')).toHaveText(before)
    const again = await ownerRest.get<{ generated_at: string }>(`monthly_reports?select=generated_at&company_id=eq.${companyId}&month=eq.${lastMonth}-01`)
    expect(again.rows[0].generated_at, 'reopening reads the saved copy').toBe(saved.rows[0].generated_at)

    await owner.getByTestId('gym-report-recalc').click()
    await owner.getByTestId('gym-report-recalc-confirm').click()
    await expect(owner.getByTestId('gym-report-value-sessions')).toHaveText(String(Number(before) + 1))

    // PDF
    const [download] = await Promise.all([owner.waitForEvent('download'), owner.getByTestId('gym-report-pdf').click()])
    expect(download.suggestedFilename()).toMatch(new RegExp(`-monthly-report-${lastMonth}\\.pdf$`))
  } finally {
    await archiveMember('gymOwner', id)
  }
})

test('R51 gym report: coaches can’t open Monthly reports or read saved reports', async ({ as }) => {
  test.skip(!(await tableThere()), 'monthly_reports not on this database yet')
  const coach = await as('gymCoach')
  await coach.goto('/company/reports')
  await expect(coach).toHaveURL(/\/coach/)
  const r = await rest('gymCoach').get('monthly_reports?select=id')
  expect(r.rows.length).toBe(0)
})
