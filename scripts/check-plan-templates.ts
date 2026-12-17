// Checks the starter plan template rules (lib/plan-templates.ts). No test framework needed:
//   npx tsc scripts/check-plan-templates.ts --outDir /tmp/cpt --module commonjs --target es2020 --skipLibCheck && node /tmp/cpt/scripts/check-plan-templates.js

import {
  STARTER_TEMPLATES, starterDays, scheduleTemplate, applyActions, overlapping, defaultWeekdays, nextMondayFrom,
  weekdaysProblem, startProblem, rangeEnd, weekdayOf, templateFromPlan, templateNameProblem, sortTemplates,
  copyExercises, type TemplateDay,
} from '../lib/plan-templates'
import { emptyPlan, normalizePlan, type PlanJson, type Weekday } from '../lib/plan-structure'

let failed = 0
const check = (label: string, ok: boolean) => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}`); if (!ok) failed++ }

// 1. Dates and weekdays
check('17 Dec 2026 is a Thursday', weekdayOf('2026-12-17') === 'Thu')
check('next Monday from Thu 17 Dec = 21 Dec', nextMondayFrom('2026-12-17') === '2026-12-21')
check('next Monday from Mon 21 Dec = that day', nextMondayFrom('2026-12-21') === '2026-12-21')
check('next Monday from Sun 27 Dec = 28 Dec', nextMondayFrom('2026-12-27') === '2026-12-28')
check('3 days = Mon / Wed / Fri', defaultWeekdays(3).join() === 'Mon,Wed,Fri')
check('4 days = Mon / Tue / Thu / Fri', defaultWeekdays(4).join() === 'Mon,Tue,Thu,Fri')
check('5 days = Mon–Fri', defaultWeekdays(5).join() === 'Mon,Tue,Wed,Thu,Fri')
check('weekdays: right count is fine', weekdaysProblem(['Mon', 'Wed', 'Fri'], 3) === null)
check('weekdays: too few says how many more', weekdaysProblem(['Mon'], 3) === 'Pick 3 days (2 more).')
check('weekdays: too many says untick', /untick 1/.test(weekdaysProblem(['Mon', 'Tue', 'Wed', 'Fri'], 3) || ''))
check('start: today is fine', startProblem('2026-12-17', '2026-12-17') === null)
check('start: yesterday refused', startProblem('2026-12-16', '2026-12-17') !== null)
check('range end of 3 weeks from 21 Dec = 10 Jan', rangeEnd('2026-12-21', 3) === '2027-01-10')

// 2. The starter content
check('four starters', STARTER_TEMPLATES.length === 4)
for (const t of STARTER_TEMPLATES) {
  check(`${t.name}: ${t.days_per_week} days defined`, t.days.length === t.days_per_week)
  const rows = starterDays(t)
  check(`${t.name}: ${t.days_per_week * 3} template days`, rows.length === t.days_per_week * 3)
  check(`${t.name}: no weights anywhere`, rows.every(r => r.exercises.every(e => !e.weight)))
  check(`${t.name}: warm-up first and cool-down last every day`, rows.every(r => r.exercises[0].name === 'Treadmill Walk' && r.exercises[r.exercises.length - 1].name === 'Hamstring Stretch'))
  const w1 = rows.filter(r => r.week_no === 1).map(r => JSON.stringify(r.exercises))
  const w3 = rows.filter(r => r.week_no === 3).map(r => JSON.stringify(r.exercises))
  check(`${t.name}: week 3 differs from week 1`, w1.join() !== w3.join())
  const warm = rows.map(r => `${r.exercises[0].sets}x${r.exercises[0].reps}`)
  check(`${t.name}: warm-up the same every week`, new Set(warm).size === 1)
  check(`${t.name}: notes`, t.notes === 'Starter programme. Review with your coach. Not medical advice.')
}
const b3 = starterDays(STARTER_TEMPLATES[0])
const squat = (w: number) => b3.find(r => r.week_no === w && r.day_no === 1)!.exercises[1]
check('B3 squat: W1 2×12, W2 3×12, W3 3×10', `${squat(1).sets}x${squat(1).reps} ${squat(2).sets}x${squat(2).reps} ${squat(3).sets}x${squat(3).reps}` === '2x12 3x12 3x10')
const plank = (w: number) => b3.find(r => r.week_no === w && r.day_no === 1)!.exercises.find(e => e.name === 'Plank')!.reps
check('B3 plank: 20 s → 30 s → 40 s', [plank(1), plank(2), plank(3)].join() === '20 s,30 s,40 s')
const i4 = starterDays(STARTER_TEMPLATES[3])
const bench = (w: number) => i4.find(r => r.week_no === w && r.day_no === 1)!.exercises[1]
check('I4 bench: 4×8 → 4×6 → 5×5, rest 2 min', [1, 2, 3].map(w => `${bench(w).sets}x${bench(w).reps}`).join() === '4x8,4x6,5x5' && bench(1).rest === '2 min')
const i4acc = i4.find(r => r.week_no === 1 && r.day_no === 1)!.exercises.find(e => e.name === 'Triceps Dips')!
check('I4 accessory: 3 × 10–12, rest 75 s', i4acc.sets === '3' && i4acc.reps === '10–12' && i4acc.rest === '75 s')
check('resolve gives the library id and name', starterDays(STARTER_TEMPLATES[0], i => ({ id: '00000000-0000-4000-8000-000000000001', name: i.name.toUpperCase() }))[0].exercises[0].exercise_id === '00000000-0000-4000-8000-000000000001')

// 3. Scheduling
const tpl = { id: 't', name: 'Beginner – 3 days (full body)', weeks: 3, days_per_week: 3, notes: 'N' }
const days: TemplateDay[] = b3.map(r => ({ template_id: 't', ...r }))
const mwf: Weekday[] = ['Mon', 'Wed', 'Fri']
const sched = scheduleTemplate(tpl, days, '2026-12-21', mwf)
check('Mon start, M/W/F: 9 days', sched.length === 9)
check('first = Mon 21 Dec, day 1', sched[0].date === '2026-12-21' && sched[0].day_no === 1 && sched[0].title === 'Full body A')
check('last = Fri 8 Jan, week 3 day 3', sched[8].date === '2027-01-08' && sched[8].week_no === 3 && sched[8].day_no === 3)
const thu = scheduleTemplate(tpl, days, '2026-12-17', mwf)
check('Thu start: day 1 on Fri, day 2 on Mon, day 3 on Wed', thu.slice(0, 3).map(s => `${s.date}:${s.day_no}`).join() === '2026-12-18:1,2026-12-21:2,2026-12-23:3')
check('Thu start: all inside 3 weeks', thu.length === 9 && thu[8].date <= rangeEnd('2026-12-17', 3))

// 4. Apply: no plans → 3 new rows
const fresh = applyActions(tpl, days, '2026-12-21', mwf, [], 'client')
check('no plans: 3 inserts on 21 Dec, 28 Dec, 4 Jan', fresh.length === 3 && fresh.every(a => a.kind === 'insert') && fresh.map(a => a.week_start).join() === '2026-12-21,2026-12-28,2027-01-04')
const w1 = fresh[0].plan_json
check('week 1: Mon / Wed / Fri workouts, others rest', w1.days.filter(x => !x.rest).map(x => x.day).join() === 'Mon,Wed,Fri')
check('week 1: Wed is Full body B', w1.days.find(x => x.day === 'Wed')!.focus === 'Full body B')
check('week note names the week', /week 2 of 3/.test(fresh[1].plan_json.note))
check('normalizePlan keeps the plan as is', JSON.stringify(normalizePlan(w1)) === JSON.stringify(w1))
check('week 3 plan differs from week 1', JSON.stringify(fresh[2].plan_json.days) !== JSON.stringify(fresh[0].plan_json.days))
// The copy is separate: changing the plan doesn't change the template days
fresh[0].plan_json.days[0].exercises[1].sets = '99'
check('editing the copy leaves the template alone', days[0].exercises[1].sets !== '99')

// 5. Apply over existing plans
const old: PlanJson = emptyPlan('Mon,Tue,Wed,Thu,Fri,Sat,Sun')
old.days.forEach(x => { x.focus = 'Old'; x.exercises = [{ name: 'Old move', sets: '1', reps: '1', rest: '', note: '' }] })
const existing = [
  { id: 'before', week_start: '2026-12-16', plan_json: old, created_by: 'coach' },          // started before: kept
  { id: 'same', week_start: '2026-12-21', plan_json: old, created_by: 'coach', created_at: '2026-12-01' }, // same start: edited
  { id: 'odd', week_start: '2027-01-07', plan_json: old, created_by: 'coach' },             // Thu inside week 3: edited, its days after 10 Jan kept
  { id: 'later', week_start: '2027-01-11', plan_json: old, created_by: 'coach' },           // after: untouched, not overlapping
]
check('overlapping: before, same, odd (not later)', overlapping(existing, '2026-12-21', rangeEnd('2026-12-21', 3)).map(p => p.id).join() === 'before,same,odd')
const acts = applyActions(tpl, days, '2026-12-21', mwf, existing, 'client')
check('acts: update same, insert 28 Dec + 4 Jan, update odd', acts.map(a => `${a.kind}:${a.kind === 'update' ? a.id : a.week_start}`).join() === 'update:same,insert:2026-12-28,insert:2027-01-04,update:odd')
check('plan that started before is left alone', !acts.some(a => a.kind === 'update' && a.id === 'before'))
const odd = acts.find(a => a.kind === 'update' && a.id === 'odd')!.plan_json
// odd covers Thu 7 Jan … Wed 13 Jan; range ends Sun 10 Jan
check('odd: Fri 8 Jan = week 3 day 3', odd.days.find(x => x.day === 'Fri')!.focus === 'Full body C')
check('odd: Thu 7 / Sat 9 / Sun 10 Jan = rest (inside the range)', ['Thu', 'Sat', 'Sun'].every(w => odd.days.find(x => x.day === w)!.rest))
check('odd: Mon 11 – Wed 13 Jan keep the old days', ['Mon', 'Tue', 'Wed'].every(w => odd.days.find(x => x.day === w)!.focus === 'Old'))
const twice = [...existing, { id: 'same2', week_start: '2026-12-21', plan_json: old, created_by: 'coach', created_at: '2026-12-05' }]
check('two plans on the same start: the newest saved one is edited', applyActions(tpl, days, '2026-12-21', mwf, twice, 'client').filter(a => a.kind === 'update').map(a => a.kind === 'update' && a.id).join() === 'same2,odd')
// Self-training member's own plan: never edited, a new row instead
const own = [{ id: 'own', week_start: '2026-12-21', plan_json: old, created_by: 'member' }]
const ownActs = applyActions(tpl, days, '2026-12-21', mwf, own, 'member')
check('own plan not edited; 3 inserts', ownActs.length === 3 && ownActs.every(a => a.kind === 'insert'))

// 6. Save as my gym's template
const p = emptyPlan('Mon,Thu')
p.days[0].focus = 'Upper'; p.days[0].exercises = [{ name: 'Bench', sets: '3', reps: '8', rest: '', note: '', weight: '40 kg' }]
p.days[3].focus = ''; p.days[3].exercises = [{ name: 'Squat', sets: '3', reps: '5', rest: '', note: '' }]
const fromPlan = templateFromPlan(p)!
check('from plan: 2 days, Mon then Thu', fromPlan.days_per_week === 2 && fromPlan.days.map(x => x.title).join() === 'Upper,Workout')
check('from plan: weight left out', !fromPlan.days[0].exercises[0].weight)
check('from plan: empty plan = null', templateFromPlan(emptyPlan()) === null)
check('copyExercises drops set targets', !copyExercises([{ name: 'X', sets: '3', reps: '10', set_targets: [{ kg: 10, reps: 10 }] }])[0].set_targets)
check('name: too short', templateNameProblem(' a ', []) !== null)
check('name: taken (case-insensitive)', templateNameProblem('My Plan', ['my plan ']) !== null)
check('name: fine', templateNameProblem('Fat loss 3 days', ['x']) === null)
check('sort: beginner by days, then intermediate', sortTemplates([
  { name: 'I4', level: 'intermediate' as const, days_per_week: 4 }, { name: 'B5', level: 'beginner' as const, days_per_week: 5 },
  { name: 'B3', level: 'beginner' as const, days_per_week: 3 },
]).map(x => x.name).join() === 'B3,B5,I4')

console.log(failed ? `\n${failed} FAILED` : '\nAll passed')
process.exit(failed ? 1 : 0)
