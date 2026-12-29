// Weights added afterwards (#152): a day ticked done without weights (what a PT client's own Done saves) gets
// them from the coach. An E2E PT member of QA Gym; the plan and the session without weights are added through
// Supabase as the owner. Nothing is deleted: the member is archived at the end.
import { test, expect, rest, e2eName, myCompanyId, createMember, archiveMember } from './fixtures'
import { devices } from '@playwright/test'
import { todayIST, weekdayIST } from './helpers'
import { checkTarget } from './target'
import { token } from './session'
import { submitLogin } from '../e2e/fixtures'
import { usernameEmail } from '../lib/phone'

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

// Needs supabase/migrations/20261229120000_as_planned_weights.sql and a gym whose clients mark plan days done
test('R79 a PT client ticks an exercise: saved at the plan\'s weights; only the coach can change them', async ({ as, browser }) => {
  const ownerRest = rest('gymOwner')
  const column = await ownerRest.get('exercise_logs?select=as_planned&limit=1')
  test.skip(column.status !== 200, 'as_planned SQL not run on dev yet')
  const owner = await as('gymOwner')
  await owner.goto('/company')
  const companyId = await myCompanyId('gymOwner')
  const gym = (await ownerRest.get<{ client_settings: Record<string, unknown> | null }>(`companies?select=client_settings&id=eq.${companyId}`)).rows[0]
  test.skip(gym?.client_settings?.client_login !== true || gym?.client_settings?.client_can_log_sessions !== true,
    'QA Gym: turn on Client app and Mark plan days done (Super Admin, dev)')

  const name = e2eName('planned')
  const exercise = `E2E Row ${name.split(' ')[1]}`
  const username = `e2ep${Date.now().toString(36)}`.slice(0, 20)
  const password = 'e2e-pass-123'
  const id = await createMember(owner, companyId, name, { client_type: 'pt', no_login: false, username, password })
  const context = await browser.newContext({ ...devices['Pixel 7'], baseURL: checkTarget().baseUrl, timezoneId: 'Asia/Kolkata' })
  try {
    const today = todayIST()
    const day = weekdayIST()
    const days = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map(d => (
      d === day
        ? { day: d, rest: false, focus: 'Back', exercises: [{ name: exercise, sets: '2', reps: '12', weight: '25 kg', rest: '', note: '' }] }
        : { day: d, rest: true, focus: '', exercises: [] }
    ))
    const plan = await ownerRest.post('weekly_plans', {
      client_id: id, week_start: mondayOf(today), plan_details: `${day}: ${exercise} 2x12`, workout_time: null,
      plan_json: { version: 1, days, note: '' },
    })
    expect(plan.status, `adding this week's plan: ${plan.error ?? ''}`).toBe(201)

    // The client ticks the exercise and taps Done
    const client = await context.newPage()
    await client.goto('/login?company=qagym')
    await submitLogin(client, username, password)
    await client.waitForURL(u => u.pathname === '/client')
    const box = client.getByRole('checkbox', { name: new RegExp(exercise) })
    if (!(await box.isVisible().catch(() => false))) await client.getByRole('button', { name: /Back/ }).first().click()
    await box.click()
    await client.locator('#day-minutes').fill('45')
    await client.getByRole('button', { name: 'Done ✓', exact: true }).click()

    const logs = () => ownerRest.get<{ id: string }>(`exercise_logs?select=id,weight,reps,as_planned,logged_by,set_details&client_id=eq.${id}`)
    await expect.poll(async () => (await logs()).rows, { message: 'the planned weights' }).toMatchObject([
      { weight: 25, reps: 12, as_planned: true, logged_by: id, set_details: [{ kg: 25, reps: 12 }, { kg: 25, reps: 12 }] },
    ])
    const logId = (await logs()).rows[0].id

    // The database: the client can't change the weight, nor add weights that aren't "as planned"
    const { supabaseUrl } = checkTarget()
    const apikey = token('gymOwner').apikey
    const auth = await (await fetch(`${supabaseUrl}/auth/v1/token?grant_type=password`, {
      method: 'POST', headers: { apikey, 'content-type': 'application/json' }, body: JSON.stringify({ email: usernameEmail(username), password }),
    })).json() as { access_token: string }
    const asClient = (method: string, path: string, body: object) => fetch(`${supabaseUrl}/rest/v1/${path}`, {
      method, headers: { apikey, authorization: `Bearer ${auth.access_token}`, 'content-type': 'application/json', prefer: 'return=minimal' }, body: JSON.stringify(body),
    })
    await asClient('PATCH', `exercise_logs?id=eq.${logId}`, { weight: 99 })
    const sessionId = (await ownerRest.get<{ id: string }>(`logged_sessions?select=id&client_id=eq.${id}`)).rows[0].id
    const own = await asClient('POST', 'exercise_logs', { session_id: sessionId, client_id: id, company_id: companyId, exercise_name: 'E2E own', position: 5, sets: 1, reps: 1, weight: 99, unit: 'kg', logged_by: id })
    expect(own.status, 'a client adding their own weights').toBe(403)
    expect((await logs()).rows).toMatchObject([{ weight: 25 }])

    // The coach corrects it: same row, no longer "as planned"
    await owner.goto(`/company/client/${id}?tab=plans`)
    await owner.getByRole('tab', { name: 'Plans', exact: true }).click()
    await owner.getByTestId('add-weights').click()
    await owner.getByLabel(`${exercise} set 2 kg`).fill('20')
    await owner.getByTestId('save-added-weights').click()
    await expect(owner.getByText('✓ Weights saved · 1 exercise')).toBeVisible()
    expect((await logs()).rows).toMatchObject([
      { id: logId, as_planned: false, set_details: [{ kg: 25, reps: 12 }, { kg: 20, reps: 12 }] },
    ])
  } finally {
    await context.close()
    await archiveMember('gymOwner', id)
  }
})
