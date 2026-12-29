// Weights added afterwards (#152): a day ticked done without weights (what a PT client's own Done saves) gets
// them from the coach. An E2E PT member of QA Gym; the plan and the session without weights are added through
// Supabase as the owner. Nothing is deleted: the member is archived at the end.
import { test, expect, rest, e2eName, myCompanyId, createMember, archiveMember } from './fixtures'
import { todayIST, weekdayIST } from './helpers'

const mondayOf = (iso: string) => {
  const d = new Date(`${iso}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7))
  return d.toISOString().slice(0, 10)
}

test('R78 a day ticked without weights: Add weights starts from the plan and fills the same session', async ({ as }) => {
  const name = e2eName('addweights')
  const exercise = `E2E Press ${name.split(' ')[1]}`
  const owner = await as('gymOwner')
  await owner.goto('/company')
  const companyId = await myCompanyId('gymOwner')
  const id = await createMember(owner, companyId, name, { client_type: 'pt' })
  try {
    const today = todayIST()
    const day = weekdayIST()
    const days = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map(d => (
      d === day
        ? { day: d, rest: false, focus: 'Legs', exercises: [{ name: exercise, sets: '2', reps: '12', weight: '25 kg', rest: '', note: '' }] }
        : { day: d, rest: true, focus: '', exercises: [] }
    ))
    const ownerRest = rest('gymOwner')
    const plan = await ownerRest.post('weekly_plans', {
      client_id: id, week_start: mondayOf(today), plan_details: `${day}: ${exercise} 2x12`, workout_time: null,
      plan_json: { version: 1, days, note: '' },
    })
    expect(plan.status, `adding this week's plan: ${plan.error ?? ''}`).toBe(201)
    const planId = (await ownerRest.get<{ id: string }>(`weekly_plans?select=id&client_id=eq.${id}`)).rows[0].id
    const sess = await ownerRest.post('logged_sessions', {
      client_id: id, weekly_plan_id: planId, session_date: today, duration_minutes: 45, notes: '',
      plan_day: `${day} · Legs`, exercises_done: { done: [exercise], total: 1 },
    })
    expect(sess.status, `adding the session: ${sess.error ?? ''}`).toBe(201)

    // Progress says it was done, not "Not logged yet"
    await owner.goto(`/company/client/${id}?tab=progress`)
    await expect(owner.getByTestId('page-client')).toContainText(name)
    await owner.getByRole('tab', { name: 'Progress', exact: true }).click()
    await expect(owner.getByTestId('progress-row').filter({ hasText: exercise })).toContainText('no weights saved')

    await owner.getByRole('tab', { name: 'Plans', exact: true }).click()
    await owner.getByTestId('add-weights').click()
    await expect(owner.getByLabel(`${exercise} set 1 kg`)).toHaveValue('25')
    await expect(owner.getByLabel(`${exercise} set 2 reps`)).toHaveValue('12')
    await owner.getByLabel(`${exercise} set 2 kg`).fill('30')
    await owner.getByTestId('save-added-weights').click()
    await expect(owner.getByText('✓ Weights saved · 1 exercise')).toBeVisible()
    await expect(owner.getByTestId('no-weights')).toHaveCount(0)

    // One log on the same session; no second session
    expect((await ownerRest.get(`exercise_logs?select=sets,reps,weight,set_details&client_id=eq.${id}`)).rows).toEqual([
      { sets: 2, reps: 12, weight: 30, set_details: [{ kg: 25, reps: 12 }, { kg: 30, reps: 12 }] },
    ])
    expect((await ownerRest.get(`logged_sessions?select=id&client_id=eq.${id}`)).rows).toHaveLength(1)
    await owner.getByRole('tab', { name: 'Progress', exact: true }).click()
    await expect(owner.getByTestId('progress-row').filter({ hasText: exercise })).toContainText('30 kg × 12')
  } finally {
    await archiveMember('gymOwner', id)
  }
})
