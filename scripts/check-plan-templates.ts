// Checks the starter plan template rules (lib/plan-templates.ts). No test framework needed:
//   npx tsc scripts/check-plan-templates.ts --outDir /tmp/cpt --module commonjs --target es2020 --skipLibCheck && node /tmp/cpt/scripts/check-plan-templates.js

import {
  STARTER_TEMPLATES, starterDays, scheduleTemplate, applyActions, overlapping, defaultWeekdays, nextMondayFrom,
  weekdaysProblem, startProblem, rangeEnd, weekdayOf, templateFromPlan, templateNameProblem, sortTemplates,
  copyExercises, STARTER_NOTE, STARTING_KG, plannedKg, weightedCount, type TemplateDay,
  selfStartProblem, selfApplyActions,
  blankDraft, draftFrom, draftProblems, draftRows, copyWeekOneToAll, filledLaterWeeks, copyName, templateSummary, dayKey,
} from '../lib/plan-templates'
import { emptyPlan, normalizePlan, type PlanJson, type Weekday } from '../lib/plan-structure'
import { prefill, firstTimeText } from '../lib/exercise-logs'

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
  check(`${t.name}: no weight text, only kg`, rows.every(r => r.exercises.every(e => !e.weight)))
  check(`${t.name}: every kg comes from the starting weights`, rows.every(r => r.exercises.every(e => e.kg == null || STARTING_KG[t.level][e.name] === e.kg)))
  const kgW = (w: number) => rows.filter(r => r.week_no === w).map(r => r.exercises.map(e => e.kg ?? '-').join()).join('|')
  check(`${t.name}: weights the same in weeks 1–3`, kgW(1) === kgW(2) && kgW(2) === kgW(3))
  check(`${t.name}: warm-up, cool-down and planks have no kg`, rows.every(r => r.exercises.every(e => !/Treadmill|Stretch|Plank|Push-Up|Dead Bug|Pull-Up|Dips|Hanging|Glute Bridge|Back Extension/.test(e.name) || e.kg == null)))
  check(`${t.name}: warm-up first and cool-down last every day`, rows.every(r => r.exercises[0].name === 'Treadmill Walk' && r.exercises[r.exercises.length - 1].name === 'Hamstring Stretch'))
  const w1 = rows.filter(r => r.week_no === 1).map(r => JSON.stringify(r.exercises))
  const w3 = rows.filter(r => r.week_no === 3).map(r => JSON.stringify(r.exercises))
  check(`${t.name}: week 3 differs from week 1`, w1.join() !== w3.join())
  const warm = rows.map(r => `${r.exercises[0].sets}x${r.exercises[0].reps}`)
  check(`${t.name}: warm-up the same every week`, new Set(warm).size === 1)
  check(`${t.name}: notes`, t.notes === STARTER_NOTE && /Starting weights are a guide\. Adjust at the first session\.$/.test(t.notes))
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
check('B3 goblet squat 8 kg, DB bench 7.5 kg', squat(1).kg === 8 && b3[0].exercises[2].kg === 7.5)
check('I4 bench 40, squat 50, deadlift 60', bench(1).kg === 40 && i4.find(r => r.day_no === 2)!.exercises[1].kg === 50 && i4.find(r => r.day_no === 4)!.exercises[1].kg === 60)
check('I4 curl is a dumbbell curl at 7.5 kg', i4.find(r => r.day_no === 3)!.exercises.find(e => /Curl/.test(e.name))!.name === 'Dumbbell Curl')
check('every starting-weight name is used', Object.entries(STARTING_KG).every(([lv, m]) => Object.keys(m).every(n => STARTER_TEMPLATES.some(t => t.level === lv && t.days.some(d => d.items.some(i => i.name === n))))))
// Applying: kg becomes the plan's weight text; none stays none
const applied = copyExercises([{ name: 'Goblet Squat', sets: '2', reps: '12', rest: '', note: '', kg: 8 }, { name: 'Plank', sets: '3', reps: '20 s', rest: '', note: '' }, { name: 'X', sets: '3', reps: '10', weight: '99 kg' }, { name: 'Y', sets: '3', reps: '10', kg: -2 }])
check('apply: kg 8 → weight "8 kg"', applied[0].weight === '8 kg' && !('kg' in applied[0]))
check('apply: no kg → no weight', !('weight' in applied[1]))
check('apply: weight text without kg left out', !('weight' in applied[2]))
check('apply: bad kg ignored', !('weight' in applied[3]))
check('apply: 7.5 kg kept', copyExercises([{ name: 'A', sets: '3', reps: '10', kg: 7.5 }])[0].weight === '7.5 kg')
// The log screen: an applied template weight pre-fills an exercise never logged; the client's last log wins
const tplEx = copyExercises([{ name: 'Goblet Squat', sets: '3', reps: '12', rest: '', note: '', kg: 8 }])[0]
check('prefill: template weight, 3 × 12 @ 8 kg', JSON.stringify(prefill(tplEx, null).sets) === JSON.stringify([{ kg: 8, reps: 12 }, { kg: 8, reps: 12 }, { kg: 8, reps: 12 }]))
check('prefill: last log beats the template weight', prefill(tplEx, { sets: 2, reps: 10, weight: 12, set_details: [{ kg: 12, reps: 10 }, { kg: 14, reps: 8 }] }).sets.map(x => `${x.kg}x${x.reps}`).join() === '12x10,14x8,14x8')
check('first time line: from the plan', firstTimeText(tplEx) === 'First time · starting weight from the plan')
check('first time line: no weight', firstTimeText({ weight: '', reps: '12', sets: '3' }) === 'First time logging this exercise')
check('first time line: plank', firstTimeText({ weight: '', reps: '20 s', sets: '3' }) === 'First time logging this exercise')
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
check('from plan: planned weight kept as kg', fromPlan.days[0].exercises[0].kg === 40 && !fromPlan.days[0].exercises[0].weight)
check('from plan: no weight = no kg', !('kg' in fromPlan.days[1].exercises[0]))
const fromLogs = templateFromPlan(p, e => (e.name === 'Squat' ? 70 : e.name === 'Bench' ? 45 : null))!
check('from plan: last logged weight beats the planned one', fromLogs.days[0].exercises[0].kg === 45 && fromLogs.days[1].exercises[0].kg === 70)
check('from plan: weightedCount', weightedCount(fromLogs.days) === 2 && weightedCount(fromPlan.days) === 1)
check('plannedKg: heaviest per-set target', plannedKg({ set_targets: [{ kg: 20, reps: 10 }, { kg: 30, reps: 6 }] }) === 30)
check('plannedKg: bodyweight = null', plannedKg({ weight: 'bodyweight' }) === null)
// A template saved from a plan, applied again: its kg comes back as the weight
check('round trip: kg → weight', copyExercises(fromLogs.days[0].exercises)[0].weight === '45 kg')
check('from plan: empty plan = null', templateFromPlan(emptyPlan()) === null)
check('copyExercises drops set targets', !copyExercises([{ name: 'X', sets: '3', reps: '10', set_targets: [{ kg: 10, reps: 10 }] }])[0].set_targets)
check('name: too short', templateNameProblem(' a ', []) !== null)
check('name: taken (case-insensitive)', templateNameProblem('My Plan', ['my plan ']) !== null)
check('name: fine', templateNameProblem('Fat loss 3 days', ['x']) === null)
check('sort: beginner by days, then intermediate', sortTemplates([
  { name: 'I4', level: 'intermediate' as const, days_per_week: 4 }, { name: 'B5', level: 'beginner' as const, days_per_week: 5 },
  { name: 'B3', level: 'beginner' as const, days_per_week: 3 },
]).map(x => x.name).join() === 'B3,B5,I4')

// Templates page (19 Dec): the builder's draft
{
  const ex = (name: string, kg?: number) => ({ name, sets: '3', reps: '10', rest: '60 s', note: '', ...(kg ? { kg } : {}) })
  const d0 = { ...blankDraft(), name: 'Fat loss', days_per_week: 2, weeks: 2 }
  const p0 = draftProblems(d0, [])
  check('draft: empty days are named', p0.some(p => /week 1 day 1, week 1 day 2, week 2 day 1, week 2 day 2/.test(p)))
  const d1 = { ...d0, grid: { [dayKey(1, 1)]: { title: 'Legs', exercises: [ex('Squat', 40)] }, [dayKey(1, 2)]: { title: 'Upper', exercises: [ex('Bench')] } } }
  check('draft: week 2 empty before copy', filledLaterWeeks(d1).length === 0 && draftProblems(d1, []).length === 1)
  const d2 = copyWeekOneToAll(d1)
  check('draft: copy week 1 fills week 2', draftProblems(d2, []).length === 0 && d2.grid[dayKey(2, 1)].title === 'Legs')
  check('draft: copy is a copy, not shared', d2.grid[dayKey(2, 1)].exercises[0] !== d1.grid[dayKey(1, 1)].exercises[0])
  check('draft: filled later weeks', filledLaterWeeks(d2).join() === '2')
  check('draft: taken name refused', draftProblems(d2, ['fat loss']).some(p => /already/.test(p)))
  const rows = draftRows({ ...d2, days_per_week: 1 })
  check('rows: only weeks × days_per_week', rows.length === 2 && rows.every(r => r.day_no === 1))
  check('rows: kg kept, no weight text', rows[0].exercises[0].kg === 40 && !('weight' in rows[0].exercises[0]))
  const withBlank = draftRows({ ...d2, grid: { ...d2.grid, [dayKey(1, 1)]: { title: ' Legs ', exercises: [ex(' '), ex('Squat', -5)] } } })
  check('rows: blank names dropped, bad kg dropped, title trimmed', withBlank[0].exercises.length === 1 && withBlank[0].exercises[0].kg === undefined && withBlank[0].title === 'Legs')
  const shrunk = { ...d2, days_per_week: 1 }
  check('draft: shrinking keeps the hidden day for later', !!shrunk.grid[dayKey(1, 2)] && draftProblems(shrunk, []).length === 0)
  const back = draftFrom({ name: 'X', level: 'intermediate', days_per_week: 1, weeks: 1, notes: null },
    [{ week_no: 1, day_no: 1, title: 'A', exercises: [ex('Row', 20)] }])
  check('draftFrom: reads the saved days', back.grid[dayKey(1, 1)].exercises[0].kg === 20 && back.level === 'intermediate' && back.notes === '')
  check('copyName: first copy', copyName('Beginner – 3 days', []) === 'Beginner – 3 days (my gym)')
  check('copyName: second copy', copyName('B', ['b (my gym)']) === 'B (my gym 2)')
  check('summary', templateSummary({ days_per_week: 1, weeks: 3 }, 1) === '1 day a week · 3 weeks · 1 exercise')
}

// Self-training members (19 Dec): weeks from a Monday, only new rows
{
  check('self start: this Monday mid-week is fine', selfStartProblem('2026-12-14', '2026-12-17') === null)
  check('self start: next Monday is fine', selfStartProblem('2026-12-21', '2026-12-17') === null)
  check('self start: last week refused', selfStartProblem('2026-12-07', '2026-12-17') !== null)
  check('self start: not a Monday refused', selfStartProblem('2026-12-17', '2026-12-17') !== null)
  const b3t = STARTER_TEMPLATES.find(t => t.level === 'beginner' && t.days.length === 3)!
  const rows = starterDays(b3t).map(d => ({ template_id: 't', ...d })) as TemplateDay[]
  const acts = selfApplyActions({ name: b3t.name, weeks: 3, notes: null, days_per_week: 3 }, rows, '2026-12-14', ['Mon', 'Wed', 'Fri'])
  check('self apply: 3 inserts, no updates', acts.length === 3 && acts.every(a => a.kind === 'insert'))
  check('self apply: weeks start on Mondays', acts.map(a => a.week_start).join() === '2026-12-14,2026-12-21,2026-12-28')
  const w1 = acts[0].plan_json.days
  check('self apply: Mon / Wed / Fri train, the rest rest', w1.filter(d => !d.rest).map(d => d.day).join() === 'Mon,Wed,Fri')
  check('self apply: week note', /week 2 of 3/.test(acts[1].plan_json.note || ''))
}

console.log(failed ? `\n${failed} FAILED` : '\nAll passed')
process.exit(failed ? 1 : 0)
