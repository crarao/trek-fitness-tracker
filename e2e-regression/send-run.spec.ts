// "Send to all" for fees due this week and grading notices / results (QA Dojo owner; lib/send-run.ts, app/send-run.tsx).
// Own E2E students, archived at the end. wa.me is never really opened: recorded, then aborted. Other families on QA
// Dojo's list are skipped, so only the E2E chats are opened. The absentees run is R39 (absentees.spec.ts).
import type { Page } from '@playwright/test'
import { test, expect, rest, e2eName, myCompanyId, createMember, archiveMember } from './fixtures'
import { todayIST, fakeIndianMobile } from './helpers'

const day = (n: number) => new Date(new Date(`${todayIST()}T00:00:00Z`).getTime() + n * 86_400_000).toISOString().slice(0, 10)
const recordChats = async (page: Page) => {
  const wa: string[] = []
  await page.context().route('https://wa.me/**', r => { wa.push(decodeURIComponent(r.request().url())); return r.abort() })
  return wa
}

test('R82 fees: one chat per family, paid and no number left out, skip gives no tick', async ({ as }) => {
  const companyId = await myCompanyId('dojoOwner')
  const owner = rest('dojoOwner')
  const branch_id = (await owner.get<{ id: string }>('branches?select=id&is_archived=eq.false&limit=1')).rows[0].id
  const tag = String(Date.now()).slice(-6)
  const phone = (first: string) => first + fakeIndianMobile().slice(1)
  const sib = { guardian_name: `Sib${tag} Parent`, guardian_phone: phone('9'), guardian_relation: 'Mother' }
  const A = e2eName('fee one'), B = e2eName('fee two')
  const page = await as('dojoOwner')
  const wa = await recordChats(page)
  await page.goto('/company')
  const ids: string[] = []
  const due = async (name: string, guardian: object, inDays: number) => {
    const id = await createMember(page, companyId, name, { branch_id, ...guardian })
    ids.push(id)
    const m = await owner.post('memberships', { profile_id: id, company_id: companyId, plan_type: '1 Month', amount_paid: 1000, start_date: day(-25), end_date: day(inDays) })
    expect(m.status, m.error).toBeLessThan(300)
    return id
  }
  try {
    await due(A, sib, 0)
    await due(B, sib, 1)
    const paid = await due(e2eName('fee paid'), { guardian_name: `Paid${tag} Parent`, guardian_phone: phone('8') }, 0)
    await due(e2eName('fee skip'), { guardian_name: `Skip${tag} Parent`, guardian_phone: phone('7') }, 0)
    await due(e2eName('fee nophone'), {}, 0)
    await page.reload()
    await expect(page.getByTestId('fees-send-all')).toBeVisible()
    await expect(page.getByTestId('fees-split')).toContainText(/₹[\d,]+ due this week/)
    await expect(page.getByTestId('fees-no-number')).toContainText(/\d+ ha(s|ve) no number/)

    // Paid on another phone after this page loaded: the run reads the fees again and leaves that family out
    await owner.post('memberships', { profile_id: paid, company_id: companyId, plan_type: '1 Month', amount_paid: 1000, start_date: day(0), end_date: day(30) })
    await page.getByTestId('fees-send-all').click()
    const bar = page.getByTestId('send-run')
    await expect(bar).toContainText('Press Send in WhatsApp')
    expect(wa, 'nothing opens before the first Next').toEqual([])
    const seen: string[] = []
    for (let i = 0; i < 300; i++) {
      const text = await bar.innerText()
      if (/opened, \d+ skipped/.test(text)) break
      seen.push(text)
      await bar.getByRole('button', { name: text.includes(`Sib${tag}`) ? 'Next' : 'Skip' }).click()
    }
    await expect(bar).toContainText(/^1 opened, \d+ skipped/)
    expect(seen.some(t => t.includes(`Skip${tag}`)), 'the other family was in the run').toBe(true)
    expect(seen.some(t => t.includes(`Paid${tag}`)), 'the family that paid was in the run').toBe(false)
    await expect.poll(() => wa.length).toBe(1)
    expect(wa[0]).toContain(sib.guardian_phone)
    expect(wa[0]).toContain(A)
    expect(wa[0]).toContain(B)
    await bar.getByRole('button', { name: 'Close' }).click()
    await expect(bar).toHaveCount(0)

    // The opened family stays ticked after a refresh, so a second run leaves them out (until the end of the day)
    await page.reload()
    await page.getByTestId('fees-send-all').click()
    const again: string[] = []
    for (let i = 0; i < 300; i++) {
      const text = await bar.innerText()
      if (/opened, \d+ skipped/.test(text)) break
      again.push(text)
      await bar.getByRole('button', { name: 'Skip' }).click()
    }
    expect(again.some(t => t.includes(`Skip${tag}`)), 'the skipped family is offered again').toBe(true)
    expect(again.some(t => t.includes(`Sib${tag}`)), 'the opened family is offered again').toBe(false)
    expect(wa.length).toBe(1)
  } finally {
    for (const id of ids) await archiveMember('dojoOwner', id)
  }
})

test('R83 grading: a stopped run carries on with the rows not sent yet; results too', async ({ as }) => {
  const owner = rest('dojoOwner')
  const ranks = (await owner.get<{ id: string }>('belt_ranks?select=id&is_active=eq.true&order=rank_order')).rows
  test.skip(ranks.length < 2, 'QA Dojo has no belt ladder on this database (grading not set up)')
  const companyId = await myCompanyId('dojoOwner')
  const names = [e2eName('run a'), e2eName('run b'), e2eName('run c')]
  const page = await as('dojoOwner')
  const wa = await recordChats(page)
  await page.goto('/company')
  const ids: string[] = []
  let examId = ''
  try {
    for (const name of names) {
      ids.push(await createMember(page, companyId, name, { current_rank_id: ranks[0].id, rank_achieved_on: day(-200),
        guardian_name: 'E2E Parent', guardian_phone: fakeIndianMobile() }))
    }
    const made = await owner.post<{ id: string }>('grading_exams', { company_id: companyId, exam_date: todayIST(), fee_amount: 500, status: 'scheduled' })
    expect(made.status, made.error).toBeLessThan(300)
    examId = made.rows[0].id
    for (const student_id of ids) {
      const c = await owner.post('grading_exam_candidates', { company_id: companyId, exam_id: examId, student_id, from_rank_id: ranks[0].id, to_rank_id: ranks[1].id })
      expect(c.status, c.error).toBeLessThan(300)
    }
    const marks = async (field: string) => (await owner.get<Record<string, string | null>>(
      `grading_exam_candidates?select=${field}&exam_id=eq.${examId}`)).rows.filter(r => r[field]).length
    const sendAll = page.getByTestId('grading-send-all'), bar = page.getByTestId('send-run')

    // Notices: open the first, skip the second, stop
    await page.goto(`/company/grading/${examId}`)
    await page.getByTestId('step-notices').click()
    await expect(sendAll).toHaveText('Send to all (3)')
    await sendAll.click()
    await bar.getByRole('button', { name: 'Next' }).click()
    await expect.poll(() => wa.length).toBe(1)
    await bar.getByRole('button', { name: 'Skip' }).click()
    await expect(bar).toContainText('3 of 3')
    await bar.getByRole('button', { name: 'Stop' }).click()
    await expect.poll(() => marks('notice_sent_at')).toBe(1)

    // After a reload only the two not sent are left
    await page.reload()
    await page.getByTestId('step-notices').click()
    await expect(sendAll).toHaveText('Send to all (2)')
    await sendAll.click()
    await bar.getByRole('button', { name: 'Next' }).click()
    await bar.getByRole('button', { name: 'Next' }).click()
    await expect(bar).toContainText('2 opened, 0 skipped')
    await expect.poll(() => marks('notice_sent_at')).toBe(3)
    await bar.getByRole('button', { name: 'Close' }).click()
    await expect(sendAll).toHaveCount(0)

    // Results, after Save results
    await page.getByTestId('step-day').click()
    for (const [i, name] of names.entries()) {
      await page.locator(`[data-testid="day-row"][data-name="${name}"]`).getByTestId(i ? 'result-pass' : 'result-fail').click()
    }
    await page.getByTestId('results-save').click()
    await expect(page.getByTestId('results')).toBeVisible()
    await expect(sendAll).toHaveText('Send to all (3)')
    await sendAll.click()
    for (let i = 0; i < 3; i++) await bar.getByRole('button', { name: 'Next' }).click()
    await expect(bar).toContainText('3 opened, 0 skipped')
    await expect.poll(() => marks('result_sent_at')).toBe(3)
    await expect.poll(() => wa.length).toBe(6)
  } finally {
    if (examId) await owner.patch(`grading_exams?id=eq.${examId}&status=eq.scheduled`, { status: 'cancelled' })
    for (const id of ids) await archiveMember('dojoOwner', id)
  }
})
