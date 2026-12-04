// Checks the "Copy one of <name>'s recent plans" list (lib/recent-plans.ts): which plans are offered
// and what each says was done. No test framework needed:
//   npx tsc scripts/check-recent-plans.ts --outDir /tmp/crp --module commonjs --target es2020 --skipLibCheck && node /tmp/crp/scripts/check-recent-plans.js

import { recentPlans, pickRecentPlans, liftText, plusDays } from '../lib/recent-plans'
import { planToText, type PlanJson } from '../lib/plan-structure'

let failed = 0
const check = (label: string, ok: boolean) => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}`); if (!ok) failed++ }

const ex = (name: string, sets = '3', reps = '10') => ({ name, sets, reps, rest: '', note: '' })
const day = (d: string, focus: string, names: string[]) => ({ day: d, rest: false, focus, exercises: names.map(n => ex(n)) })
const rest = (d: string) => ({ day: d, rest: true, focus: '', exercises: [] })
const json = {
  version: 1, note: '',
  days: [day('Mon', 'Push', ['Bench Press', 'Shoulder Press']), rest('Tue'), day('Wed', 'Legs', ['Squat']), rest('Thu'),
    day('Fri', 'Pull', ['Row']), rest('Sat'), rest('Sun')],
} as PlanJson
const plan = (id: string, week: string, created = `${week}T08:00:00Z`) =>
  ({ id, week_start: week, plan_details: planToText(json), plan_json: json, created_at: created })

const today = '2026-12-02' // Wednesday
// Weekly plans (Mondays) from 12 Oct to 7 Dec (next week's plan is not offered); 23 Nov has two saves
const plans = [
  plan('p1012', '2026-10-12'), plan('p1019', '2026-10-19'), plan('p1026', '2026-10-26'), plan('p1102', '2026-11-02'),
  plan('p1109', '2026-11-09'), plan('p1116', '2026-11-16'), plan('p1123a', '2026-11-23', '2026-11-22T08:00:00Z'),
  plan('p1123b', '2026-11-23', '2026-11-23T09:00:00Z'), plan('p1130', '2026-11-30'), plan('p1207', '2026-12-07'),
]

// 1. Picking: started only, one per week (the newest saved), newest first, 5 at most
const picked = pickRecentPlans(plans, today)
check('5 plans offered', picked.length === 5)
check('next week\'s plan not offered', !picked.some(p => p.id === 'p1207'))
check('newest week first', picked[0].id === 'p1130')
check('a week saved twice shows the newest save', picked[1].id === 'p1123b' && !picked.some(p => p.id === 'p1123a'))
check('stops after 5 weeks', picked[4].id === 'p1102')
check('limit can be changed', pickRecentPlans(plans, today, 2).length === 2)

// 2. What was done, last week (23 Nov): Mon all ticked with weights, Wed missed, Fri logged without ticks
const sessions = [
  { id: 's1', weekly_plan_id: 'p1123b', plan_day: 'Mon · Push', session_date: '2026-11-23', exercises_done: { done: ['Bench Press', 'Shoulder Press'], total: 2 } },
  { id: 's2', weekly_plan_id: 'p1123b', plan_day: 'Fri · Pull', session_date: '2026-11-27', exercises_done: null },
  // this week: Mon done with only Bench ticked
  { id: 's3', weekly_plan_id: 'p1130', plan_day: 'Mon · Push', session_date: '2026-11-30', exercises_done: { done: ['Bench Press'], total: 2 } },
]
const logs = [
  { session_id: 's1', exercise_id: null, exercise_name: 'Bench Press', sets: 3, reps: 6, weight: 40, set_details: [{ kg: 35, reps: 8 }, { kg: 40, reps: 6 }, { kg: 40, reps: 5 }] },
  { session_id: 's1', exercise_id: null, exercise_name: 'Shoulder Press', sets: 3, reps: 10, weight: 15, set_details: null },
  { session_id: 's2', exercise_id: null, exercise_name: 'Row', sets: 3, reps: 10, weight: 50, set_details: null },
  { session_id: 's3', exercise_id: null, exercise_name: 'Bench Press', sets: 3, reps: 6, weight: 42.5, set_details: null },
]
const list = recentPlans(plans, sessions, logs, today)
const last = list.find(r => r.plan.id === 'p1123b')!
check('last week: 2 of 3 days done', last.adherence?.done === 2 && last.adherence?.planned === 3)
check('last week: three workout days with dates', last.days.map(d => `${d.day} ${d.date}`).join(',') === 'Mon 2026-11-23,Wed 2026-11-25,Fri 2026-11-27')
check('last week: Mon done, Wed missed, Fri done', last.days.map(d => d.state).join(',') === 'done,missed,done')
check('ticked exercises are done', last.days[0].exercises.every(e => e.done))
check('logged sets shown per exercise', last.days[0].exercises[0].logged === '35 kg × 8 · 40 kg × 6 · 40 kg × 5')
check('logged without ticks still counts as done', last.days[2].exercises[0].done && last.days[2].exercises[0].logged === '3×10 @ 50 kg')
check('missed day: nothing done', last.days[1].exercises.every(e => !e.done && !e.logged))
check('planned detail kept', last.days[0].exercises[0].planned === '3 x 10')
check('top lifts heaviest first', last.top.map(t => `${t.name} ${liftText(t)}`).join(' | ') === 'Row 50 kg × 10 | Bench Press 40 kg × 6 | Shoulder Press 15 kg × 10')
check('labels for workout days only', last.labels.join(',') === 'Mon · Push,Wed · Legs,Fri · Pull')
check('exercise count', last.exerciseCount === 4)
check('last week is not current', !last.current)

const cur = list[0]
check('this week is current', cur.current && cur.weekEnd === '2026-12-06')
check('this week: today not logged yet = still to come, not missed', cur.days[1].state === 'upcoming')
check('this week: Fri still to come', cur.days[2].state === 'upcoming')
check('this week: only Bench ticked', cur.days[0].exercises[0].done && !cur.days[0].exercises[1].done)
check('decimal weight', liftText(cur.top[0]) === '42.5 kg × 6')

// 3. Older text-only plan: labels from the text, no day detail
const text = { id: 't1', week_start: '2026-11-23', plan_details: 'Monday – Chest\n- Bench\n\nThursday – Back\n- Row', plan_json: null, created_at: '2026-11-23T00:00:00Z' }
const t = recentPlans([text], [], [], today)[0]
check('text plan: no structured days', t.json === null && t.days.length === 0)
check('text plan: labels from the text', t.labels.length === 2)

// 4. Unlinked sessions inside the week count for the top lifts
const loose = recentPlans([plan('p', '2026-11-23')], [{ id: 'u', weekly_plan_id: null, plan_day: null, session_date: '2026-11-24' }],
  [{ session_id: 'u', exercise_id: null, exercise_name: 'Deadlift', sets: 1, reps: 3, weight: 100 }], today)[0]
check('unlinked session in the week: top lift', loose.top[0]?.name === 'Deadlift' && loose.adherence?.done === 1)

check('plusDays crosses a month', plusDays('2026-11-27', 6) === '2026-12-03')

console.log(failed ? `\n${failed} check(s) failed` : '\nAll checks passed')
if (failed) process.exit(1)
