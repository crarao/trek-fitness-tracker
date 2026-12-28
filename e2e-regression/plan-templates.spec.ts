// Starter plan templates (17 Dec, lib/plan-templates.ts): a coach applies "Beginner – 3 days" to an E2E PT member
// of QA Gym from next Monday on Mon / Wed / Fri. Checks the preview (9 days), the 3 plan rows (week 3 differs from
// week 1), the template left unchanged, and that applying again over the same dates asks first and edits the same
// 3 rows in place (nothing is added twice, nothing deleted). Needs the SQL + `npm run seed:templates` on dev:
// skipped until the templates are there.
import { test, expect, rest, e2eName, myCompanyId, createMember, archiveMember } from './fixtures'

test('R52 plan templates: apply Beginner 3-day, preview, 3 weeks, template unchanged, replace asks first', async ({ as }) => {
  const coachRest = rest('gymCoach')
  const tpl = await coachRest.get<{ id: string; name: string }>('plan_templates?select=id,name&company_id=is.null&days_per_week=eq.3&level=eq.beginner&archived=eq.false')
  test.skip(tpl.status !== 200 || !tpl.rows.length, 'plan templates not set up on dev yet (SQL + npm run seed:templates)')
  const templateId = tpl.rows[0].id
  const daysBefore = JSON.stringify((await coachRest.get(`plan_template_days?select=week_no,day_no,title,exercises&template_id=eq.${templateId}&order=week_no,day_no`)).rows)

  const name = e2eName('tpl')
  const owner = await as('gymOwner')
  await owner.goto('/company')
  const companyId = await myCompanyId('gymOwner')
  const id = await createMember(owner, companyId, name, { client_type: 'pt' })
  try {
    const coach = await as('gymCoach')
    const applyOnce = async (expectReplace: boolean) => {
      await coach.goto(`/company/client/${id}?tab=plans`)
      await expect(coach.getByTestId('page-client')).toContainText(name)
      // On a Monday the programme starts today, so the second time this week has a plan and + New plan is in its ⋯ menu
      // (only this week's plan shows a ⋯ until another one is opened)
      const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' })
      const planToday = (await coachRest.get(`weekly_plans?select=id&client_id=eq.${id}&week_start=eq.${today}`)).rows.length > 0
      if (planToday) {
        await coach.getByRole('button', { name: /^Plan actions/ }).first().click()
        await coach.getByRole('menuitem', { name: '+ New plan' }).click()
      } else await coach.getByRole('button', { name: '+ New plan' }).first().click()
      await coach.getByTestId('start-from-template').click()
      await coach.getByTestId('template-3-beginner').first().click()
      await expect(coach.getByTestId('template-weekdays').getByRole('button', { pressed: true })).toHaveText(['Mon', 'Wed', 'Fri'])
      await coach.getByTestId('template-preview-btn').click()
      await expect(coach.getByTestId('template-preview-day')).toHaveCount(9)
      await coach.getByTestId('template-apply').click()
      if (expectReplace) {
        await expect(coach.getByTestId('template-replace')).toContainText('Replace the plan for these dates?')
        await coach.getByTestId('template-apply').click()
      }
      await expect(coach.getByTestId('template-sheet')).toHaveCount(0)
    }

    await applyOnce(false)
    type Row = { id: string; week_start: string; plan_json: { days: { day: string; rest: boolean; exercises: { sets: string; reps: string }[] }[] } }
    const read = async () => (await rest('gymCoach').get<Row>(`weekly_plans?select=id,week_start,plan_json&client_id=eq.${id}&order=week_start`)).rows
    await expect.poll(async () => (await read()).length).toBe(3)
    const first = await read()
    const workouts = (r: Row) => r.plan_json.days.filter(d => !d.rest).map(d => d.day).join()
    expect(first.map(workouts)).toEqual(['Mon,Wed,Fri', 'Mon,Wed,Fri', 'Mon,Wed,Fri'])
    expect(JSON.stringify(first[2].plan_json.days)).not.toBe(JSON.stringify(first[0].plan_json.days))
    // Starting weights (17 Dec): the template's kg is copied as the plan's weight text; bodyweight / timed none
    type Ex = { name: string; weight?: string }
    const mon = first[0].plan_json.days.find(d => d.day === 'Mon')!.exercises as Ex[]
    expect(mon.find(e => e.name === 'Goblet Squat')?.weight).toBe('8 kg')
    expect(mon.find(e => e.name === 'Plank')?.weight).toBeUndefined()
    expect(mon.every(e => !('kg' in e))).toBe(true)

    // The template itself is unchanged
    expect(JSON.stringify((await coachRest.get(`plan_template_days?select=week_no,day_no,title,exercises&template_id=eq.${templateId}&order=week_no,day_no`)).rows)).toBe(daysBefore)

    // Again over the same dates: asked first, the same 3 rows edited in place
    await applyOnce(true)
    const again = await read()
    expect(again.map(r => r.id)).toEqual(first.map(r => r.id))
  } finally {
    await archiveMember('gymOwner', id)
  }
})
