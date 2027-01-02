// Belt grading Phase 2, PR A (QA Dojo, dev only: grading is on for QA Dojo there): belt chips + belt history.
// Own E2E student: joins as White, then moves to the next belt; archived at the end. Seeded records are not touched.
import type { Route } from '@playwright/test'
import { test, expect, rest, e2eName, myCompanyId, createMember, callApi, archiveMember } from './fixtures'
import { todayIST, fakeIndianMobile } from './helpers'

type Rank = { id: string; rank_order: number; belt_name: string; kyu: number | null; is_active: boolean }

test.describe.serial('Belt chips + history', () => {
  const student = e2eName('belt student')
  let studentId = ''
  let white: Rank | undefined
  let next: Rank | undefined

  test('R21 chip on the student page and the sensei home; history shows Joined then Changed', async ({ as }) => {
    const ranks = (await rest('dojoOwner').get<Rank>('belt_ranks?select=id,rank_order,belt_name,kyu,is_active&is_active=eq.true&order=rank_order')).rows
    test.skip(ranks.length < 2, 'QA Dojo has no belt ladder on this database (grading not set up)')
    ;[white, next] = ranks

    const page = await as('dojoOwner')
    await page.goto('/company')
    const companyId = await myCompanyId('dojoOwner')
    studentId = await createMember(page, companyId, student, { current_rank_id: white!.id, rank_achieved_on: '2026-01-05' })
    // A belt change through the app's own route (as Profile → Edit does); it appends the 'manual' history row
    const changed = await callApi(page, '/api/update-client', { user_id: studentId, current_rank_id: next!.id, rank_achieved_on: todayIST() })
    expect(changed.status, JSON.stringify(changed.json)).toBe(200)

    await page.goto(`/company/client/${studentId}`)
    await expect(page.getByTestId('page-client')).toContainText(student)
    const nextChip = next!.kyu ? `${next!.kyu} kyu` : next!.belt_name
    await expect(page.getByTestId('page-client').getByTestId('belt-chip').first()).toContainText(nextChip)
    const rows = page.getByTestId('belt-history-row')
    await expect(rows).toHaveCount(2)
    await expect(rows.nth(0)).toContainText('Changed')
    await expect(rows.nth(1)).toContainText('Joined')
    await expect(rows.nth(1)).toContainText(white!.belt_name)

    // Sensei: sees the chip on their home list and the history (read-only)
    const sensei = await as('dojoSensei')
    await sensei.goto('/coach')
    const row = sensei.locator(`[data-testid="coach-row"][data-name="${student}"]`)
    await expect(row.getByTestId('belt-chip')).toContainText(nextChip)
    await sensei.goto(`/company/client/${studentId}`)
    await expect(sensei.getByTestId('belt-history-row')).toHaveCount(2)
  })

  test.afterAll(async () => {
    if (studentId) await archiveMember('dojoOwner', studentId)
  })
})

// Phase 2, PR B: schedule an exam, pick an eligible student, a not-yet one can't be ticked, untick keeps the row,
// sensei sees it read-only; the exam is cancelled and the students archived at the end (nothing deleted).
test.describe.serial('Grading exam: schedule + pick', () => {
  const ready = e2eName('grading ready')
  const notYet = e2eName('grading not yet')
  const ids: string[] = []
  let examId = ''

  const isoDaysFromToday = (n: number) => {
    const d = new Date(Date.now() + 5.5 * 3600_000)
    d.setUTCDate(d.getUTCDate() + n)
    return d.toISOString().slice(0, 10)
  }

  test('R22 schedule an exam and pick students', async ({ as }) => {
    const ranks = (await rest('dojoOwner').get<Rank>('belt_ranks?select=id,rank_order,belt_name,kyu,is_active&is_active=eq.true&order=rank_order')).rows
    test.skip(ranks.length < 2, 'QA Dojo has no belt ladder on this database (grading not set up)')
    const page = await as('dojoOwner')
    await page.goto('/company')
    const companyId = await myCompanyId('dojoOwner')
    // White for 200 days (ready for Yellow) and White since today (not yet)
    ids.push(await createMember(page, companyId, ready, { current_rank_id: ranks[0].id, rank_achieved_on: isoDaysFromToday(-200) }))
    ids.push(await createMember(page, companyId, notYet, { current_rank_id: ranks[0].id, rank_achieved_on: todayIST() }))

    await page.goto('/company/grading')
    await expect(page.getByTestId('page-grading')).toBeVisible()
    await page.getByTestId('exam-new').click()
    await page.getByLabel('Exam date').fill(isoDaysFromToday(14))
    await page.getByLabel('Exam time').fill('09:30')
    await page.getByTestId('exam-save').click()
    await page.waitForURL(u => /\/company\/grading\/[0-9a-f-]{36}$/.test(u.pathname))
    examId = page.url().split('/').pop()!.split('?')[0]
    await expect(page.getByTestId('page-grading-exam')).toBeVisible()
    await expect(page.getByTestId('picked-count')).toHaveText('0')

    const readyBox = page.getByRole('checkbox', { name: `${ready} sits the exam` })
    const notYetBox = page.getByRole('checkbox', { name: `${notYet} sits the exam` })
    await expect(notYetBox).toBeDisabled()
    await expect(page.locator(`[data-testid="candidate-row"][data-name="${notYet}"]`)).toContainText('to go')

    await readyBox.click()
    await expect(readyBox).toHaveAttribute('aria-checked', 'true')
    await expect(page.getByTestId('picked-count')).toHaveText('1')
    const cand = async () => (await rest('dojoOwner').get<{ removed_at: string | null; from_rank_id: string; to_rank_id: string }>(
      `grading_exam_candidates?select=removed_at,from_rank_id,to_rank_id&exam_id=eq.${examId}&student_id=eq.${ids[0]}`)).rows
    await expect.poll(cand).toEqual([expect.objectContaining({ removed_at: null, from_rank_id: ranks[0].id, to_rank_id: ranks[1].id })])

    // Untick: the row stays, marked removed (never erased); tick again brings it back
    await readyBox.click()
    await expect(readyBox).toHaveAttribute('aria-checked', 'false')
    await expect.poll(async () => (await cand())[0]?.removed_at).not.toBeNull()
    await readyBox.click()
    await expect(readyBox).toHaveAttribute('aria-checked', 'true')
    await expect.poll(async () => (await cand())[0]?.removed_at).toBeNull()

    // Sensei: sees the exam and the picked student, no checkboxes
    const sensei = await as('dojoSensei')
    await sensei.goto(`/company/grading/${examId}`)
    await expect(sensei.getByTestId('page-grading-exam')).toBeVisible()
    await expect(sensei.locator(`[data-testid="candidate-row"][data-name="${ready}"]`)).toBeVisible()
    await expect(sensei.getByRole('checkbox')).toHaveCount(0)

    // Cancel the exam (kept, status cancelled)
    // The confirm() is accepted by the shared fixture (fixtures.ts: page.on('dialog', accept)); a second accept here throws
    await page.getByTestId('exam-cancel').click()
    await expect.poll(async () => (await rest('dojoOwner').get<{ status: string }>(`grading_exams?select=status&id=eq.${examId}`)).rows[0]?.status)
      .toBe('cancelled')
  })

  test.afterAll(async () => {
    if (examId) await rest('dojoOwner').patch(`grading_exams?id=eq.${examId}&status=eq.scheduled`, { status: 'cancelled' })
    for (const id of ids) await archiveMember('dojoOwner', id)
  })
})

// Phase 2, PR C: notice → exam day (fee paid, Pass / Fail) → Save results (belts move, 'exam' history row)
// → Save again changes nothing → Undo puts the belts back. Own E2E students; exam cancelled and students archived at the end.
test.describe.serial('Grading exam: notices, results, undo', () => {
  const passer = e2eName('grading pass')
  const failer = e2eName('grading fail')
  const ids: string[] = []
  let examId = ''
  type Prof = { current_rank_id: string | null; rank_achieved_on: string | null }
  const profileOf = async (id: string) => (await rest('dojoOwner').get<Prof>(`profiles?select=current_rank_id,rank_achieved_on&id=eq.${id}`)).rows[0]
  const examRows = async (id: string) => (await rest('dojoOwner').get<{ source: string; rank_id: string; voided_at: string | null }>(
    `student_grades?select=source,rank_id,voided_at&student_id=eq.${id}&exam_id=eq.${examId}`)).rows

  test('R23 notice, results, save twice, undo', async ({ as }) => {
    const ranks = (await rest('dojoOwner').get<Rank>('belt_ranks?select=id,rank_order,belt_name,kyu,is_active&is_active=eq.true&order=rank_order')).rows
    test.skip(ranks.length < 2, 'QA Dojo has no belt ladder on this database (grading not set up)')
    const page = await as('dojoOwner')
    await page.context().route('https://wa.me/**', r => r.abort())   // the WhatsApp tab is never really opened
    await page.goto('/company')
    const companyId = await myCompanyId('dojoOwner')
    const since = new Date(Date.now() - 200 * 86_400_000).toISOString().slice(0, 10)
    for (const name of [passer, failer]) {
      ids.push(await createMember(page, companyId, name, { current_rank_id: ranks[0].id, rank_achieved_on: since,
        guardian_name: 'E2E Parent', guardian_phone: fakeIndianMobile(), guardian_relation: 'Mother' }))
    }
    // An exam today (past dates are allowed), one fee
    const made = await rest('dojoOwner').post<{ id: string }>('grading_exams', { company_id: companyId, exam_date: todayIST(), fee_amount: 500, status: 'scheduled' })
    expect(made.status, 'could not add the E2E exam').toBeLessThan(300)
    examId = made.rows[0].id
    await page.goto(`/company/grading/${examId}`)
    await expect(page.getByTestId('page-grading-exam')).toBeVisible()
    for (const name of [passer, failer]) {
      const box = page.getByRole('checkbox', { name: `${name} sits the exam` })
      await box.click()
      await expect(box).toHaveAttribute('aria-checked', 'true')
    }

    // Notices: Send opens WhatsApp to the parent and marks it sent
    await page.getByTestId('step-notices').click()
    const notice = page.locator(`[data-testid="notice-row"][data-name="${passer}"]`)
    const send = notice.getByTestId('notice-send')
    await expect(send).toHaveAttribute('href', /^https:\/\/wa\.me\/91\d{10}\?text=Namaste/)
    const popup = page.waitForEvent('popup').catch(() => null)
    await send.click()
    await (await popup)?.close()
    await expect(notice.getByTestId('notice-send-sent')).toBeVisible()

    // Exam day: Save is off until both are marked
    await page.getByTestId('step-day').click()
    const save = page.getByTestId('results-save')
    await expect(save).toBeDisabled()
    const passRow = page.locator(`[data-testid="day-row"][data-name="${passer}"]`)
    // Fee paid, then Pass straight after: the fee's reply comes late and must not wipe the Pass (#153)
    let feeReplied = false
    const lateFee = async (r: Route) => {
      const req = r.request()
      if (req.method() !== 'PATCH' || !(req.postData() || '').includes('fee_paid')) return r.fallback()
      const response = await r.fetch()
      await new Promise(done => setTimeout(done, 2000))
      await r.fulfill({ response })
      feeReplied = true
    }
    await page.route('**/rest/v1/grading_exam_candidates*', lateFee)
    await passRow.getByLabel(`${passer} fee paid`).check()
    await passRow.getByTestId('result-pass').click()
    await expect.poll(() => feeReplied).toBe(true)
    const passSaved = async () => (await rest('dojoOwner').get<{ fee_paid: boolean; result: string | null }>(
      `grading_exam_candidates?select=fee_paid,result&exam_id=eq.${examId}&student_id=eq.${ids[0]}`)).rows[0]
    await expect.poll(passSaved).toEqual({ fee_paid: true, result: 'pass' })
    await page.unroute('**/rest/v1/grading_exam_candidates*', lateFee)
    await expect(passRow.getByLabel(`${passer} fee paid`)).toBeChecked()
    await expect(passRow.getByTestId('result-pass')).toHaveAttribute('aria-pressed', 'true')
    await expect(save).toBeDisabled()
    // The last mark is slow to save: it shows at once, but Save stays off until the database has it
    await page.route('**/rest/v1/grading_exam_candidates*', async r => {
      if (r.request().method() === 'PATCH') await new Promise(done => setTimeout(done, 2000))
      await r.fallback()
    })
    const failButton = page.locator(`[data-testid="day-row"][data-name="${failer}"]`).getByTestId('result-fail')
    await failButton.click()
    await expect(failButton).toHaveAttribute('aria-pressed', 'true')
    expect(await save.isDisabled(), 'Save results while a mark is still being saved').toBe(true)
    await expect(save).toBeEnabled()
    // The confirm() is accepted by the shared fixture (fixtures.ts: page.on('dialog', accept)); a second accept here throws
    await save.click()
    await expect(page.getByTestId('results')).toBeVisible()

    // The pass moved up one belt from the exam date, with an 'exam' history row; the fail didn't change
    await expect.poll(async () => (await profileOf(ids[0]))?.current_rank_id).toBe(ranks[1].id)
    expect((await profileOf(ids[0]))?.rank_achieved_on).toBe(todayIST())
    expect(await examRows(ids[0])).toEqual([expect.objectContaining({ source: 'exam', rank_id: ranks[1].id, voided_at: null })])
    expect((await profileOf(ids[1]))?.current_rank_id).toBe(ranks[0].id)
    expect(await examRows(ids[1])).toEqual([])

    // Save again (straight to the database function): nothing changes
    const twice = await rest('dojoOwner').post<{ ok: boolean; already?: boolean }>('rpc/save_grading_results', { p_exam_id: examId })
    expect(twice.status).toBeLessThan(300)
    expect(await examRows(ids[0])).toHaveLength(1)

    // Undo: the belt goes back, the exam row is kept but marked undone, the exam is open again
    // The confirm() is accepted by the shared fixture (fixtures.ts: page.on('dialog', accept)); a second accept here throws
    await page.getByTestId('results-undo').click()
    await expect.poll(async () => (await profileOf(ids[0]))?.current_rank_id).toBe(ranks[0].id)
    expect((await examRows(ids[0]))[0]?.voided_at).not.toBeNull()
    await expect(page.getByTestId('results-save')).toBeVisible()
  })

  test.afterAll(async () => {
    if (examId) await rest('dojoOwner').patch(`grading_exams?id=eq.${examId}&status=eq.scheduled`, { status: 'cancelled' })
    for (const id of ids) await archiveMember('dojoOwner', id)
  })
})

// The exam fee on screen: ₹737, or 737 on its own. Not any "737": at 07:37 the E2E names hold "0737.."
const FEE_737 = /₹\s*737|(?<!\d)737(?!\d)/

// 27 Dec: exam fees are hidden from senseis (screen and database), and a belt's minimum classes flags a student
// without blocking the tick. Belts are super admin only, so the minimum is added to the page's belt read (nothing saved).
test.describe.serial('Grading: fees hidden from senseis, minimum classes', () => {
  const student = e2eName('grading minimum')
  let studentId = ''
  let examId = ''

  test('R74 minimum classes flags but does not block; a sensei sees the exam without any fee', async ({ as }) => {
    const ranks = (await rest('dojoOwner').get<Rank>('belt_ranks?select=id,rank_order,belt_name,kyu,is_active&is_active=eq.true&order=rank_order')).rows
    test.skip(ranks.length < 2, 'QA Dojo has no belt ladder on this database (grading not set up)')
    const page = await as('dojoOwner')
    await page.goto('/company')
    const companyId = await myCompanyId('dojoOwner')
    const since = new Date(Date.now() - 200 * 86_400_000).toISOString().slice(0, 10)
    studentId = await createMember(page, companyId, student, { current_rank_id: ranks[0].id, rank_achieved_on: since })
    const made = await rest('dojoOwner').post<{ id: string }>('grading_exams', { company_id: companyId, exam_date: todayIST(), fee_amount: 737, status: 'scheduled' })
    expect(made.status, 'could not add the E2E exam').toBeLessThan(300)
    examId = made.rows[0].id

    // No classes attended, 24 needed: listed under Short on classes, and the owner can still tick
    await page.route('**/rest/v1/belt_ranks*', async r => {
      const res = await r.fetch()
      const rows = await res.json() as Rank[]
      await r.fulfill({ response: res, json: rows.map(b => (b.id === ranks[1].id ? { ...b, min_classes_from_previous: 24 } : b)) })
    })
    await page.goto(`/company/grading/${examId}`)
    const row = page.getByTestId('exam-short-classes').locator(`[data-testid="candidate-row"][data-name="${student}"]`)
    await expect(row).toContainText('0 of 24 classes')
    const box = page.getByRole('checkbox', { name: `${student} sits the exam` })
    await box.click()
    await expect(box).toHaveAttribute('aria-checked', 'true')
    await expect(page.getByTestId('page-grading-exam')).toContainText(FEE_737)

    // Sensei: the list and the exam open, with the student and no fee anywhere (screen or what the page reads)
    const sensei = await as('dojoSensei')
    const read: string[] = []
    sensei.on('response', async r => { if (/grading_exam|gym_grading/.test(r.url())) read.push(await r.text().catch(() => '')) })
    await sensei.goto('/company/grading')
    await expect(sensei.getByTestId('exam-row').first()).toBeVisible()
    await expect(sensei.getByTestId('exam-row').filter({ hasText: 'Fee' })).toHaveCount(0)
    await sensei.goto(`/company/grading/${examId}`)
    const exam = sensei.getByTestId('page-grading-exam')
    await expect(exam).toContainText(student)
    await expect(exam).not.toContainText(/fee/i)
    await expect(exam).not.toContainText(FEE_737)
    expect(read.join(' ')).not.toMatch(/fee_amount|belt_fees|fee_paid/)
  })

  test('R75 database: a sensei can\'t read the exam tables, only the lists without fees', async () => {
    test.skip(!examId, 'R74 did not run')
    const fn = await rest('dojoSensei').post<Record<string, unknown>>('rpc/gym_grading_exams', {})
    test.skip(fn.status === 404, 'Run supabase/migrations/20261227120000_grading_sensei_fees_min_classes.sql on dev first')
    const mine = fn.rows.find(e => e.id === examId)
    expect(mine, 'the sensei should get the exam').toBeTruthy()
    expect(Object.keys(mine!)).not.toEqual(expect.arrayContaining(['fee_amount']))
    expect(Object.keys(mine!)).not.toEqual(expect.arrayContaining(['belt_fees']))
    const list = await rest('dojoSensei').post<Record<string, unknown>>('rpc/gym_grading_candidates', {})
    const cand = list.rows.find(c => c.exam_id === examId)
    expect(cand, 'the sensei should get the student on it').toBeTruthy()
    expect('fee_paid' in cand!).toBe(false)
    expect((await rest('dojoSensei').get(`grading_exams?select=id,fee_amount&id=eq.${examId}`)).rows).toEqual([])
    expect((await rest('dojoSensei').get(`grading_exam_candidates?select=id,fee_paid&exam_id=eq.${examId}`)).rows).toEqual([])
    // Owners get nothing from the sensei functions, and still read the table
    expect((await rest('dojoOwner').post('rpc/gym_grading_exams', {})).rows).toEqual([])
    expect((await rest('dojoOwner').get(`grading_exams?select=id&id=eq.${examId}`)).rows).toHaveLength(1)
  })

  // 1 Jan: a manager without the money switch. There is no QA Dojo manager login, so the owner's page is told it is one
  // (the profile read only); the rows and saves are real.
  test('R80 a manager without money runs the exam without seeing the fee, and editing it keeps the fee', async ({ as }) => {
    test.skip(!examId, 'R74 did not run')
    const page = await as('dojoOwner')
    await page.route(/\/rest\/v1\/profiles\?select=role.*staff_permissions/, async r => {
      const res = await r.fetch()
      await r.fulfill({ response: res, json: { ...await res.json(), role: 'partner', staff_permissions: { money: false } } })
    })
    const read: string[] = []
    page.on('response', async r => { if (/rest\/v1\/grading_exam/.test(r.url())) read.push(await r.text().catch(() => '')) })
    await page.goto('/company/grading')
    await expect(page.getByTestId('exam-row').first()).toBeVisible()
    await expect(page.getByTestId('exam-row').filter({ hasText: 'Fee' })).toHaveCount(0)
    await page.getByTestId('exam-new').click()
    await expect(page.getByLabel('Exam fee')).toHaveCount(0)

    await page.goto(`/company/grading/${examId}`)
    const exam = page.getByTestId('page-grading-exam')
    await expect(exam).toContainText(student)
    await expect(exam).not.toContainText(FEE_737)
    await page.getByTestId('step-notices').click()
    await expect(page.getByTestId('notice-no-fee')).toBeVisible()
    await page.getByTestId('step-day').click()
    await expect(page.locator(`[data-testid="day-row"][data-name="${student}"]`)).toBeVisible()
    await expect(page.getByRole('checkbox', { name: `${student} fee paid` })).toHaveCount(0)

    await page.getByTestId('exam-edit').click()
    await expect(page.getByLabel('Exam fee')).toHaveCount(0)
    await page.getByLabel('Notes').fill('E2E edited by a manager')
    await page.getByTestId('exam-save').click()
    await expect(page.getByTestId('exam-form')).toHaveCount(0)   // closes once saved
    await expect(exam).toContainText('E2E edited by a manager')
    expect(read.join(' ')).not.toMatch(/fee_amount|belt_fees|fee_paid/)
    const saved = (await rest('dojoOwner').get<{ fee_amount: number; notes: string }>(`grading_exams?select=fee_amount,notes&id=eq.${examId}`)).rows[0]
    expect(saved).toEqual({ fee_amount: 737, notes: 'E2E edited by a manager' })
  })

  test.afterAll(async () => {
    if (examId) await rest('dojoOwner').patch(`grading_exams?id=eq.${examId}&status=eq.scheduled`, { status: 'cancelled' })
    if (studentId) await archiveMember('dojoOwner', studentId)
  })
})
