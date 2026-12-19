// Starter plan templates (17 Dec 2026; SQL supabase/migrations/20261217150000_plan_templates.sql).
// A template is a programme of `weeks` weeks (3 for the starters) with `days_per_week` training days each.
// Applying it copies its days into the client's ordinary weekly_plans rows (one 7-day row per week), so
// editing the client's plan never changes the template, and every screen that reads plans works unchanged.
//
// Placing the days: the coach picks a start date and the weekdays. In each 7-day window from the start, the
// picked weekdays in date order get template days 1, 2, 3… (a Thursday start with Mon / Wed / Fri runs
// Fri = day 1, Mon = day 2, Wed = day 3). Plans run from any weekday (lib/plan-structure.ts daysInWeekOrder).
//
// Existing plans in the range are never deleted and never silently overwritten (applyActions):
//   * the coach is asked first (overlapping)
//   * a plan the gym made that starts inside the range is edited in place: the dates inside the range get the
//     template's content, its dates after the range keep what they had
//   * every template week without such a plan is a new row; a plan that started before the range stays as it
//     is, the newer row covers the range's dates (the newest week_start wins, lib/coach-today.ts planCovering)
//   * a self-training member's own plan (created_by = the member) is never edited: it repeats weekly, so
//     rewriting it would repeat the template's week forever. The new rows cover the range instead.

import {
  WEEKDAYS, normalizePlan, MAX_EXERCISES_PER_DAY, type PlanDay, type PlanExercise, type PlanJson, type Weekday,
} from './plan-structure'
import { plusDays, mondayOf } from './self-training'
import { parseWeight } from './exercise-logs'

export type TemplateLevel = 'beginner' | 'intermediate'
export const TEMPLATE_LEVELS: { value: TemplateLevel; label: string }[] = [
  { value: 'beginner', label: 'Beginner' },
  { value: 'intermediate', label: 'Intermediate' },
]
export const levelLabel = (l: string | null | undefined) => TEMPLATE_LEVELS.find(x => x.value === l)?.label ?? 'Other'

export type PlanTemplate = {
  id: string
  company_id: string | null
  name: string
  level: TemplateLevel
  days_per_week: number
  weeks: number
  notes: string | null
  archived: boolean
}
// A template's exercise: the plan shape plus an optional starting weight (17 Dec, weights on templates).
// `kg` lives only in plan_template_days.exercises; applying copies it into the plan as weight "8 kg"
// (copyExercises), where the log screen pre-fills it for an exercise the client has never logged.
// No kg = bodyweight / no starting weight.
export type TemplateExercise = PlanExercise & { kg?: number }
export type TemplateDay = {
  template_id: string
  week_no: number
  day_no: number
  title: string
  exercises: TemplateExercise[]
}

export const TEMPLATE_COLUMNS = 'id, company_id, name, level, days_per_week, weeks, notes, archived'
export const TEMPLATE_DAY_COLUMNS = 'template_id, week_no, day_no, title, exercises'
export const STARTER_NOTE = 'Starter programme. Review with your coach. Not medical advice. Starting weights are a guide. Adjust at the first session.'

// ---------------------------------------------------------------------------------------------
// Weekdays and dates
// ---------------------------------------------------------------------------------------------

// Pre-ticked weekdays for a template with n days a week (3 = Mon / Wed / Fri, 4 = Mon / Tue / Thu / Fri, 5 = Mon–Fri)
export function defaultWeekdays(n: number): Weekday[] {
  const by: Record<number, Weekday[]> = {
    1: ['Mon'], 2: ['Mon', 'Thu'], 3: ['Mon', 'Wed', 'Fri'], 4: ['Mon', 'Tue', 'Thu', 'Fri'],
    5: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'], 6: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'], 7: [...WEEKDAYS],
  }
  return by[n] ?? by[3]
}

// Weekday of a 'YYYY-MM-DD' date (UTC, so the viewer's timezone can't move it)
export function weekdayOf(iso: string): Weekday {
  const [y, m, d] = iso.slice(0, 10).split('-').map(Number)
  return WEEKDAYS[(new Date(Date.UTC(y, m - 1, d)).getUTCDay() + 6) % 7]
}

// The default start: today when it is a Monday, else the coming Monday
export function nextMondayFrom(today: string): string {
  const w = WEEKDAYS.indexOf(weekdayOf(today))
  return w === 0 ? today.slice(0, 10) : plusDays(today, 7 - w)
}

// Problem with the picked weekdays, or null
export function weekdaysProblem(picked: readonly string[], daysPerWeek: number): string | null {
  const n = new Set(picked.filter(d => (WEEKDAYS as readonly string[]).includes(d))).size
  if (n === daysPerWeek) return null
  return n < daysPerWeek
    ? `Pick ${daysPerWeek} days (${daysPerWeek - n} more).`
    : `This programme has ${daysPerWeek} days a week: untick ${n - daysPerWeek}.`
}

// Problem with the start date, or null. Today or later only.
export function startProblem(start: string, today: string): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(start || '')) return 'Pick the start date.'
  if (start < today) return 'Pick today or a later date.'
  return null
}

// A self-training member's own plans start on a Monday (lib/self-training.ts), so they pick this week or a
// later week: the start must be a Monday, from this week's Monday on (19 Dec)
export function selfStartProblem(start: string, today: string): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(start || '')) return 'Pick the week to start.'
  if (weekdayOf(start) !== 'Mon') return 'Pick a week (it starts on a Monday).'
  if (start < mondayOf(today)) return 'Pick this week or a later one.'
  return null
}

// What a self-training member's Apply writes: one new own plan per template week, from each week's Monday.
// Nothing is edited: a newer own plan for the same Monday wins (lib/self-training.ts), so earlier ones stay as
// they were, and the last week repeats until they change it, like any own plan.
export function selfApplyActions(
  tpl: Pick<PlanTemplate, 'name' | 'weeks' | 'notes' | 'days_per_week'>, days: TemplateDay[], start: string,
  picked: readonly Weekday[],
): ApplyAction[] {
  return applyActions(tpl, days, start, picked, [], '')
}

// The last day a template applied from `start` covers
export const rangeEnd = (start: string, weeks: number) => plusDays(start, weeks * 7 - 1)

// ---------------------------------------------------------------------------------------------
// Schedule: which template day falls on which date
// ---------------------------------------------------------------------------------------------

export type ScheduledDay = { date: string; weekday: Weekday; week_no: number; day_no: number; title: string; exercises: PlanExercise[] }

// One entry per training date, in date order. Days missing from the template are skipped.
export function scheduleTemplate(
  tpl: Pick<PlanTemplate, 'weeks' | 'days_per_week'>, days: TemplateDay[], start: string, picked: readonly Weekday[],
): ScheduledDay[] {
  const chosen = new Set(picked)
  const byKey = new Map(days.map(d => [`${d.week_no}:${d.day_no}`, d]))
  const out: ScheduledDay[] = []
  for (let w = 1; w <= tpl.weeks; w++) {
    let n = 0
    for (let i = 0; i < 7; i++) {
      const date = plusDays(start, (w - 1) * 7 + i)
      const weekday = weekdayOf(date)
      if (!chosen.has(weekday)) continue
      n++
      if (n > tpl.days_per_week) break
      const d = byKey.get(`${w}:${n}`)
      if (d) out.push({ date, weekday, week_no: w, day_no: n, title: d.title, exercises: copyExercises(d.exercises) })
    }
  }
  return out
}

// A template's starting weight: a number of kg above 0 (up to 1000), else null
export function templateKg(v: unknown): number | null {
  const n = typeof v === 'string' ? Number(v) : v
  return typeof n === 'number' && isFinite(n) && n > 0 && n <= 1000 ? Math.round(n * 100) / 100 : null
}

// A clean copy of a template day's exercises for a plan: the template's `kg` becomes the plan's weight "8 kg"
// (17 Dec; none = no weight, as before), any other weight text and per-set targets are left out
export function copyExercises(list: unknown): PlanExercise[] {
  const items = Array.isArray(list) ? list : []
  return items.flatMap(raw => {
    const plan = normalizePlan({ days: [{ day: 'Mon', focus: 'x', exercises: [raw] }] })
    const e = plan?.days[0].exercises[0]
    if (!e) return []
    const { weight: _w, set_targets: _t, ...rest } = e
    void _w; void _t
    const kg = templateKg(raw && typeof raw === 'object' ? (raw as { kg?: unknown }).kg : null)
    return [kg == null ? { ...rest } : { ...rest, weight: `${kg} kg` }]
  })
}

// The weight an exercise is planned at: its weight text ("40 kg"), else the heaviest per-set target. null = none.
export function plannedKg(e: Pick<PlanExercise, 'weight' | 'set_targets'>): number | null {
  const w = parseWeight(e.weight)
  if (w != null) return w
  const t = (e.set_targets || []).map(x => x.kg).filter((x): x is number => typeof x === 'number' && x > 0)
  return t.length ? Math.max(...t) : null
}

// The 7-day plan for the window starting `weekStart`: dates inside [start, end] get the schedule's day (or rest),
// dates outside keep the `keep` plan's day for that weekday (rest when there's none)
export function planForWindow(
  weekStart: string, schedule: ScheduledDay[], start: string, end: string, note: string, keep?: PlanJson | null,
): PlanJson {
  const byDate = new Map(schedule.map(s => [s.date, s]))
  const days: PlanDay[] = WEEKDAYS.map(day => ({ day, rest: true, focus: '', exercises: [] }))
  for (let i = 0; i < 7; i++) {
    const date = plusDays(weekStart, i)
    const wd = weekdayOf(date)
    const idx = WEEKDAYS.indexOf(wd)
    if (date < start || date > end) {
      const old = keep?.days.find(d => d.day === wd)
      if (old) days[idx] = { ...old, exercises: old.exercises.map(e => ({ ...e })) }
      continue
    }
    const s = byDate.get(date)
    if (s) days[idx] = { day: wd, rest: false, focus: s.title.slice(0, 60), exercises: s.exercises.map(e => ({ ...e })) }
  }
  return { version: 1, note: (note || (keep?.note ?? '')).slice(0, 300), days }
}

// The plan's closing note: "Beginner – 3 days · week 2 of 3. Starter programme…"
export function weekNote(tpl: Pick<PlanTemplate, 'name' | 'weeks' | 'notes'>, weekNo: number): string {
  return `${tpl.name} · week ${weekNo} of ${tpl.weeks}.${tpl.notes ? ' ' + tpl.notes : ''}`.slice(0, 300)
}

// ---------------------------------------------------------------------------------------------
// Existing plans in the range, and what Apply writes
// ---------------------------------------------------------------------------------------------

export type ExistingPlan = { id: string; week_start: string; plan_json?: unknown; created_by?: string | null; created_at?: string | null }

// Plans whose 7 days touch [start, end]: the coach is asked before anything is written
export function overlapping<T extends ExistingPlan>(plans: T[], start: string, end: string): T[] {
  return plans.filter(p => {
    const s = p.week_start.slice(0, 10)
    return s <= end && plusDays(s, 6) >= start
  }).sort((a, b) => a.week_start.localeCompare(b.week_start))
}

export type ApplyAction =
  | { kind: 'insert'; week_start: string; plan_json: PlanJson }
  | { kind: 'update'; id: string; week_start: string; plan_json: PlanJson }

// What Apply writes (see the top of this file). `clientId` = the member, to leave their own plans alone.
export function applyActions(
  tpl: Pick<PlanTemplate, 'name' | 'weeks' | 'notes' | 'days_per_week'>, days: TemplateDay[], start: string,
  picked: readonly Weekday[], existing: ExistingPlan[], clientId: string,
): ApplyAction[] {
  const end = rangeEnd(start, tpl.weeks)
  const schedule = scheduleTemplate(tpl, days, start, picked)
  const weekOf = (date: string) => Math.floor(daysBetween(start, date) / 7) + 1
  const out: ApplyAction[] = []
  // Plans the gym made that start inside the range: edited in place (the newest saved one per start date)
  const inside = new Map<string, ExistingPlan>()
  for (const p of existing) {
    const s = p.week_start.slice(0, 10)
    if (s < start || s > end) continue
    if (p.created_by && p.created_by === clientId) continue
    const had = inside.get(s)
    if (!had || (p.created_at || '') > (had.created_at || '')) inside.set(s, p)
  }
  for (const [s, p] of [...inside.entries()].sort(([a], [b]) => a.localeCompare(b))) {
    const keep = p.plan_json ? normalizePlan(p.plan_json) : null
    out.push({ kind: 'update', id: p.id, week_start: s, plan_json: planForWindow(s, schedule, start, end, weekNote(tpl, weekOf(s)), keep) })
  }
  for (let w = 1; w <= tpl.weeks; w++) {
    const ws = plusDays(start, (w - 1) * 7)
    if (inside.has(ws)) continue
    out.push({ kind: 'insert', week_start: ws, plan_json: planForWindow(ws, schedule, start, end, weekNote(tpl, w)) })
  }
  return out.sort((a, b) => a.week_start.localeCompare(b.week_start))
}

function daysBetween(a: string, b: string): number {
  const t = (s: string) => { const [y, m, d] = s.slice(0, 10).split('-').map(Number); return Date.UTC(y, m - 1, d) }
  return Math.round((t(b) - t(a)) / 86400000)
}

// ---------------------------------------------------------------------------------------------
// "Save as my gym's template": one client plan → a 1-week template of its workout days (Mon…Sun order)
// ---------------------------------------------------------------------------------------------

// Each exercise keeps a starting weight as `kg` (17 Dec): the client's last logged weight for it (`loggedKg`,
// the heaviest set of their last log), else the weight it is planned at, else none (bodyweight).
export function templateFromPlan(
  plan: PlanJson, loggedKg?: (e: PlanExercise) => number | null,
): { days_per_week: number; days: { week_no: 1; day_no: number; title: string; exercises: TemplateExercise[] }[] } | null {
  const work = plan.days.filter(d => !d.rest && d.exercises.length)
  if (!work.length) return null
  return {
    days_per_week: work.length,
    days: work.map((d, i) => ({
      week_no: 1, day_no: i + 1, title: (d.focus || 'Workout').slice(0, 60),
      exercises: d.exercises.flatMap((e): TemplateExercise[] => {
        const [copy] = copyExercises([e])
        if (!copy) return []
        const { weight: _w, ...rest } = copy
        void _w
        const kg = templateKg(loggedKg?.(e) ?? null) ?? templateKg(plannedKg(e))
        return [kg == null ? rest : { ...rest, kg }]
      }),
    })),
  }
}

// How many exercises of a template shape carry a starting weight (the Save sheet's line)
export const weightedCount = (days: { exercises: TemplateExercise[] }[]) =>
  days.reduce((n, d) => n + d.exercises.filter(e => e.kg != null).length, 0)

export function templateNameProblem(name: string, taken: string[]): string | null {
  const n = name.trim()
  if (n.length < 2) return 'Give the template a name.'
  if (n.length > 80) return 'Keep the name under 80 characters.'
  if (taken.some(t => t.trim().toLowerCase() === n.toLowerCase())) return 'Your gym already has a template with this name.'
  return null
}

// Group the list for the picker: Beginner first, then by days a week, then name; global and the gym's own together
export function sortTemplates<T extends Pick<PlanTemplate, 'level' | 'days_per_week' | 'name'>>(list: T[]): T[] {
  const lv = (l: string) => { const i = TEMPLATE_LEVELS.findIndex(x => x.value === l); return i < 0 ? 99 : i }
  return [...list].sort((a, b) => lv(a.level) - lv(b.level) || a.days_per_week - b.days_per_week || a.name.localeCompare(b.name))
}

// ---------------------------------------------------------------------------------------------
// The four global starter templates (seeded by scripts/seed-plan-templates.ts)
// ---------------------------------------------------------------------------------------------
// `name` is the exercise as it is called in the starter exercise list (supabase/seed_exercises.sql); `asked`
// is how the programme was written (17 Dec brief). The seed script matches `name` to the library and lists
// every exercise where the two differ, so a coach can review the substitutions.

type Kind = 'warmup' | 'main' | 'accessory' | 'timed' | 'cooldown'
export type StarterItem = { name: string; asked: string; kind: Kind; note?: string }
type Dose = { sets: string; reps: string; rest: string }
type Scheme = Record<Kind, [Dose, Dose, Dose]>
export type StarterTemplate = {
  name: string
  level: TemplateLevel
  days_per_week: number
  weeks: 3
  notes: string
  days: { title: string; items: StarterItem[] }[]
  scheme: Scheme
}

const d = (sets: string, reps: string, rest: string): Dose => ({ sets, reps, rest })
const same = (x: Dose): [Dose, Dose, Dose] => [x, x, x]
// Warm-up and cool-down stay the same every week; planks go 20 s → 30 s → 40 s
const WARM = same(d('1', '5 min', ''))
const PLANK: [Dose, Dose, Dose] = [d('3', '20 s', '60 s'), d('3', '30 s', '60 s'), d('3', '40 s', '60 s')]
const BEG_REST = '60–90 s'

const warmup: StarterItem = { name: 'Treadmill Walk', asked: 'Warm-up: 5 min treadmill or bike', kind: 'warmup', note: 'Warm-up. Or stationary bike' }
const cooldown: StarterItem = { name: 'Hamstring Stretch', asked: 'Cool-down: 5 min stretching', kind: 'cooldown', note: 'Cool-down: stretch legs, hips, chest and shoulders' }
const it = (name: string, asked: string, kind: Kind = 'main', note?: string): StarterItem => ({ name, asked, kind, ...(note ? { note } : {}) })
const withWarm = (items: StarterItem[]) => [warmup, ...items, cooldown]

export const STARTER_TEMPLATES: StarterTemplate[] = [
  {
    name: 'Beginner – 3 days (full body)',
    level: 'beginner', days_per_week: 3, weeks: 3, notes: STARTER_NOTE,
    scheme: {
      warmup: WARM, cooldown: WARM, timed: PLANK,
      main: [d('2', '12', BEG_REST), d('3', '12', BEG_REST), d('3', '10', BEG_REST)],
      accessory: [d('2', '12', BEG_REST), d('3', '12', BEG_REST), d('3', '10', BEG_REST)],
    },
    days: [
      { title: 'Full body A', items: withWarm([
        it('Goblet Squat', 'Goblet squat'), it('Dumbbell Bench Press', 'DB bench press'), it('Lat Pulldown', 'Lat pulldown'),
        it('Dumbbell Romanian Deadlift', 'DB Romanian deadlift'), it('Plank', 'Plank', 'timed'),
      ]) },
      { title: 'Full body B', items: withWarm([
        it('Leg Press', 'Leg press'), it('Seated Cable Row', 'Seated cable row'), it('Seated Dumbbell Shoulder Press', 'DB shoulder press'),
        it('Glute Bridge', 'Glute bridge'), it('Dead Bug', 'Dead bug'),
      ]) },
      { title: 'Full body C', items: withWarm([
        it('Bulgarian Split Squat', 'DB split squat', 'main', 'Hold dumbbells; back foot on the floor to start'),
        it('Push-Up', 'Push-ups (incline if needed)', 'main', 'Incline (hands on a bench) if needed'),
        it('One-Arm Dumbbell Row', 'DB row'), it('Lying Leg Curl', 'Leg curl'), it('Side Plank', 'Side plank', 'timed', 'Each side'),
      ]) },
    ],
  },
  {
    name: 'Beginner – 4 days (upper / lower)',
    level: 'beginner', days_per_week: 4, weeks: 3, notes: STARTER_NOTE,
    scheme: {
      warmup: WARM, cooldown: WARM, timed: PLANK,
      main: [d('3', '12', BEG_REST), d('3', '10', BEG_REST), d('4', '10', BEG_REST)],
      accessory: same(d('2', '12–15', '60 s')),
    },
    days: [
      { title: 'Upper 1', items: withWarm([
        it('Dumbbell Bench Press', 'DB bench press'), it('Lat Pulldown', 'Lat pulldown'), it('Seated Dumbbell Shoulder Press', 'DB shoulder press'),
        it('Seated Cable Row', 'Seated cable row'), it('Dumbbell Curl', 'DB bicep curl', 'accessory'), it('Triceps Pushdown', 'Tricep pushdown', 'accessory'),
      ]) },
      { title: 'Lower 1', items: withWarm([
        it('Goblet Squat', 'Goblet squat'), it('Dumbbell Romanian Deadlift', 'DB Romanian deadlift'), it('Leg Extension', 'Leg extension', 'accessory'),
        it('Lying Leg Curl', 'Leg curl', 'accessory'), it('Standing Calf Raise', 'Calf raise', 'accessory'), it('Plank', 'Plank', 'timed'),
      ]) },
      { title: 'Upper 2', items: withWarm([
        it('Incline Dumbbell Press', 'Incline DB press'), it('One-Arm Dumbbell Row', 'DB row'), it('Dumbbell Lateral Raise', 'Lateral raise', 'accessory'),
        it('Face Pull', 'Face pull', 'accessory'), it('Hammer Curl', 'Hammer curl', 'accessory'), it('Overhead Triceps Extension', 'Overhead tricep extension', 'accessory'),
      ]) },
      { title: 'Lower 2', items: withWarm([
        it('Leg Press', 'Leg press'), it('Barbell Hip Thrust', 'Hip thrust', 'main', 'Barbell or dumbbell'), it('Walking Lunge', 'Walking lunges'),
        it('Lying Leg Curl', 'Leg curl', 'accessory'), it('Standing Calf Raise', 'Calf raise', 'accessory'), it('Dead Bug', 'Dead bug', 'accessory'),
      ]) },
    ],
  },
  {
    name: 'Beginner – 5 days (push / pull / legs / upper / lower)',
    level: 'beginner', days_per_week: 5, weeks: 3, notes: STARTER_NOTE,
    scheme: {
      warmup: WARM, cooldown: WARM, timed: PLANK,
      main: [d('3', '12', BEG_REST), d('3', '10', BEG_REST), d('4', '10', BEG_REST)],
      accessory: [d('3', '12', BEG_REST), d('3', '10', BEG_REST), d('4', '10', BEG_REST)],
    },
    days: [
      { title: 'Push', items: withWarm([
        it('Dumbbell Bench Press', 'DB bench press'), it('Seated Dumbbell Shoulder Press', 'DB shoulder press'), it('Incline Dumbbell Press', 'Incline DB press'),
        it('Dumbbell Lateral Raise', 'Lateral raise'), it('Triceps Pushdown', 'Tricep pushdown'),
      ]) },
      { title: 'Pull', items: withWarm([
        it('Lat Pulldown', 'Lat pulldown'), it('Seated Cable Row', 'Seated cable row'), it('Face Pull', 'Face pull'),
        it('Dumbbell Curl', 'DB bicep curl'), it('Back Extension', 'Back extension'),
      ]) },
      { title: 'Legs', items: withWarm([
        it('Goblet Squat', 'Goblet squat'), it('Leg Press', 'Leg press'), it('Lying Leg Curl', 'Leg curl'),
        it('Standing Calf Raise', 'Calf raise'), it('Plank', 'Plank', 'timed'),
      ]) },
      { title: 'Upper', items: withWarm([
        it('Push-Up', 'Push-ups'), it('One-Arm Dumbbell Row', 'DB row'), it('Arnold Press', 'Arnold press'),
        it('Hammer Curl', 'Hammer curl'), it('Overhead Triceps Extension', 'Overhead tricep extension'),
      ]) },
      { title: 'Lower', items: withWarm([
        it('Dumbbell Romanian Deadlift', 'DB Romanian deadlift'), it('Walking Lunge', 'Walking lunges'), it('Barbell Hip Thrust', 'Hip thrust', 'main', 'Barbell or dumbbell'),
        it('Leg Extension', 'Leg extension'), it('Side Plank', 'Side plank', 'timed', 'Each side'),
      ]) },
    ],
  },
  {
    name: 'Intermediate – 4 days (upper / lower, barbell)',
    level: 'intermediate', days_per_week: 4, weeks: 3, notes: STARTER_NOTE,
    scheme: {
      warmup: WARM, cooldown: WARM, timed: PLANK,
      main: [d('4', '8', '2 min'), d('4', '6', '2 min'), d('5', '5', '2 min')],
      accessory: same(d('3', '10–12', '75 s')),
    },
    days: [
      { title: 'Upper strength', items: withWarm([
        it('Barbell Bench Press', 'Barbell bench press'), it('Barbell Bent-Over Row', 'Barbell row'), it('Barbell Overhead Press', 'Overhead press'),
        it('Pull-Up', 'Pull-ups (assisted if needed)', 'accessory', 'Assisted if needed'), it('Triceps Dips', 'Tricep dips', 'accessory'),
      ]) },
      { title: 'Lower strength', items: withWarm([
        it('Barbell Back Squat', 'Barbell back squat'), it('Romanian Deadlift', 'Barbell Romanian deadlift'),
        it('Bulgarian Split Squat', 'Bulgarian split squat', 'accessory'), it('Lying Leg Curl', 'Leg curl', 'accessory'),
        it('Hanging Leg Raise', 'Hanging knee raise', 'accessory', 'Knees bent (hanging knee raise)'),
      ]) },
      { title: 'Upper volume', items: withWarm([
        it('Incline Barbell Bench Press', 'Incline barbell press'), it('Lat Pulldown', 'Lat pulldown', 'accessory'),
        it('Seated Dumbbell Shoulder Press', 'DB shoulder press', 'accessory'), it('Seated Cable Row', 'Cable row', 'accessory'),
        it('Dumbbell Curl', 'Bicep curl', 'accessory'), it('Dumbbell Lateral Raise', 'Lateral raise', 'accessory'),
      ]) },
      { title: 'Lower volume', items: withWarm([
        it('Deadlift', 'Barbell deadlift'), it('Front Squat', 'Front squat or leg press', 'main', 'Or leg press'),
        it('Barbell Hip Thrust', 'Hip thrust', 'accessory'), it('Walking Lunge', 'Walking lunges', 'accessory'),
        it('Standing Calf Raise', 'Calf raise', 'accessory'),
      ]) },
    ],
  },
]

// Starting weights (17 Dec brief), kg; dumbbells per hand. The same every week: the coach raises them.
// Exercises not listed (push-ups, planks, dead bug, back extension, glute bridge, pull-ups, dips, hanging
// knee raise, warm-up, cool-down) are bodyweight: no kg.
export const STARTING_KG: Record<TemplateLevel, Record<string, number>> = {
  beginner: {
    'Goblet Squat': 8, 'Dumbbell Bench Press': 7.5, 'Incline Dumbbell Press': 6, 'Seated Dumbbell Shoulder Press': 5,
    'Arnold Press': 5, 'One-Arm Dumbbell Row': 8, 'Dumbbell Romanian Deadlift': 8, 'Bulgarian Split Squat': 5,
    'Walking Lunge': 5, 'Dumbbell Lateral Raise': 2.5, 'Dumbbell Curl': 5, 'Hammer Curl': 5, 'Overhead Triceps Extension': 7.5,
    'Lat Pulldown': 25, 'Seated Cable Row': 25, 'Face Pull': 10, 'Triceps Pushdown': 15, 'Leg Press': 40,
    'Leg Extension': 20, 'Lying Leg Curl': 20, 'Barbell Hip Thrust': 20, 'Standing Calf Raise': 20,
  },
  intermediate: {
    'Barbell Bench Press': 40, 'Barbell Bent-Over Row': 35, 'Barbell Overhead Press': 25, 'Barbell Back Squat': 50,
    'Romanian Deadlift': 40, 'Deadlift': 60, 'Incline Barbell Bench Press': 30, 'Front Squat': 35, 'Barbell Hip Thrust': 40,
    'Lat Pulldown': 40, 'Seated Cable Row': 35, 'Seated Dumbbell Shoulder Press': 10, 'Bulgarian Split Squat': 8,
    'Dumbbell Curl': 7.5, 'Dumbbell Lateral Raise': 4, 'Lying Leg Curl': 25, 'Walking Lunge': 8, 'Standing Calf Raise': 30,
  },
}

// The template's days as rows: week 1…3 × day 1…N, sets / reps / rest from the scheme for that week.
// `resolve` gives each exercise its library id and name (the seed script); without it the names stay as written.
export function starterDays(
  t: StarterTemplate, resolve?: (item: StarterItem) => { id: string; name: string },
): { week_no: number; day_no: number; title: string; exercises: TemplateExercise[] }[] {
  const out: { week_no: number; day_no: number; title: string; exercises: TemplateExercise[] }[] = []
  for (let w = 1; w <= t.weeks; w++) {
    t.days.forEach((day, i) => {
      out.push({
        week_no: w, day_no: i + 1, title: day.title,
        exercises: day.items.map(item => {
          const dose = t.scheme[item.kind][w - 1]
          const lib = resolve?.(item)
          const ex: TemplateExercise = { name: lib?.name ?? item.name, sets: dose.sets, reps: dose.reps, rest: dose.rest, note: item.note ?? '' }
          if (lib?.id) ex.exercise_id = lib.id
          const kg = STARTING_KG[t.level][item.name]
          if (kg) ex.kg = kg
          return ex
        }),
      })
    })
  }
  return out
}

// ---------------------------------------------------------------------------------------------
// The Templates page (19 Dec, app/company/templates/page.tsx): build, edit, copy and archive a gym's own templates
// ---------------------------------------------------------------------------------------------
// The builder keeps every day it has seen in a grid keyed "week:day", so making the template shorter and then
// longer again brings those days back. Saving writes only the days inside weeks × days_per_week (upsert on
// template_id, week_no, day_no). Rows outside stay in the database (nothing is deleted, Rule #1) and are never
// read: scheduleTemplate stops at the template's weeks and days_per_week.

export type DraftDay = { title: string; exercises: TemplateExercise[] }
export type TemplateDraft = {
  name: string
  level: TemplateLevel
  days_per_week: number
  weeks: number
  notes: string
  grid: Record<string, DraftDay> // "week:day"
}

export const MAX_TEMPLATE_WEEKS = 12
export const MAX_TEMPLATE_NOTES = 400
export const dayKey = (week: number, day: number) => `${week}:${day}`

export const blankDraft = (): TemplateDraft =>
  ({ name: '', level: 'beginner', days_per_week: 3, weeks: 1, notes: '', grid: {} })

// A saved template (with its days) as a draft for the builder
export function draftFrom(
  tpl: Pick<PlanTemplate, 'name' | 'level' | 'days_per_week' | 'weeks' | 'notes'>,
  days: Pick<TemplateDay, 'week_no' | 'day_no' | 'title' | 'exercises'>[],
): TemplateDraft {
  const grid: Record<string, DraftDay> = {}
  for (const d of days) {
    grid[dayKey(d.week_no, d.day_no)] = {
      title: d.title || '',
      exercises: (Array.isArray(d.exercises) ? d.exercises : []).map(e => ({ ...e })),
    }
  }
  return {
    name: tpl.name, level: tpl.level === 'intermediate' ? 'intermediate' : 'beginner',
    days_per_week: tpl.days_per_week, weeks: tpl.weeks, notes: tpl.notes || '', grid,
  }
}

export const draftDay = (draft: TemplateDraft, week: number, day: number): DraftDay =>
  draft.grid[dayKey(week, day)] ?? { title: '', exercises: [] }

// Week 1's days copied over every other week (the builder's "Copy week 1 to weeks 2–N")
export function copyWeekOneToAll(draft: TemplateDraft): TemplateDraft {
  const grid = { ...draft.grid }
  for (let w = 2; w <= draft.weeks; w++) {
    for (let n = 1; n <= draft.days_per_week; n++) {
      const src = draftDay(draft, 1, n)
      grid[dayKey(w, n)] = { title: src.title, exercises: src.exercises.map(e => ({ ...e })) }
    }
  }
  return { ...draft, grid }
}

// Weeks (other than week 1) that already have exercises: "Copy week 1" asks before replacing them
export function filledLaterWeeks(draft: TemplateDraft): number[] {
  const out: number[] = []
  for (let w = 2; w <= draft.weeks; w++) {
    let has = false
    for (let n = 1; n <= draft.days_per_week; n++) if (draftDay(draft, w, n).exercises.some(e => e.name.trim())) has = true
    if (has) out.push(w)
  }
  return out
}

// What stops a save, in plain words (empty = fine). `taken` = the gym's other template names.
export function draftProblems(draft: TemplateDraft, taken: string[]): string[] {
  const out: string[] = []
  const nameP = templateNameProblem(draft.name, taken)
  if (nameP) out.push(nameP)
  if (!(draft.days_per_week >= 1 && draft.days_per_week <= 7)) out.push('Pick 1 to 7 training days a week.')
  if (!(draft.weeks >= 1 && draft.weeks <= MAX_TEMPLATE_WEEKS)) out.push(`Pick 1 to ${MAX_TEMPLATE_WEEKS} weeks.`)
  if (draft.notes.length > MAX_TEMPLATE_NOTES) out.push(`Keep the note under ${MAX_TEMPLATE_NOTES} characters.`)
  const empty: string[] = []
  for (let w = 1; w <= draft.weeks; w++) {
    for (let n = 1; n <= draft.days_per_week; n++) {
      if (!draftDay(draft, w, n).exercises.some(e => e.name.trim())) empty.push(draft.weeks > 1 ? `week ${w} day ${n}` : `day ${n}`)
    }
  }
  if (empty.length) {
    const shown = empty.length > 4 ? `${empty.slice(0, 4).join(', ')} and ${empty.length - 4} more` : empty.join(', ')
    out.push(`Add at least one exercise to ${shown}.`)
  }
  for (let w = 1; w <= draft.weeks; w++) {
    for (let n = 1; n <= draft.days_per_week; n++) {
      if (draftDay(draft, w, n).exercises.length > MAX_EXERCISES_PER_DAY) out.push(`Up to ${MAX_EXERCISES_PER_DAY} exercises a day.`)
    }
  }
  return [...new Set(out)]
}

// The rows a save writes: weeks × days_per_week, tidy exercises (no blank names, kg checked), titles ≤ 60
export function draftRows(draft: TemplateDraft): { week_no: number; day_no: number; title: string; exercises: TemplateExercise[] }[] {
  const rows: { week_no: number; day_no: number; title: string; exercises: TemplateExercise[] }[] = []
  for (let w = 1; w <= draft.weeks; w++) {
    for (let n = 1; n <= draft.days_per_week; n++) {
      const d = draftDay(draft, w, n)
      rows.push({
        week_no: w, day_no: n, title: d.title.trim().slice(0, 60),
        exercises: d.exercises.filter(e => e.name.trim()).map(e => {
          const { kg: _kg, weight: _w, set_targets: _t, ...rest } = e
          void _kg; void _w; void _t
          const kg = templateKg(e.kg)
          return kg == null ? { ...rest, name: rest.name.trim() } : { ...rest, name: rest.name.trim(), kg }
        }),
      })
    }
  }
  return rows
}

// A starter template's name made free for a copy in the gym: "<name> (my gym)", then "(my gym 2)"…
export function copyName(name: string, taken: string[]): string {
  const low = new Set(taken.map(t => t.trim().toLowerCase()))
  const base = `${name.trim()} (my gym)`.slice(0, 80)
  if (!low.has(base.toLowerCase())) return base
  for (let i = 2; i < 100; i++) {
    const n = `${name.trim()} (my gym ${i})`.slice(0, 80)
    if (!low.has(n.toLowerCase())) return n
  }
  return base
}

// One line per template for the list: "3 days a week · 3 weeks · 27 exercises"
export function templateSummary(t: Pick<PlanTemplate, 'days_per_week' | 'weeks'>, exerciseCount?: number): string {
  const parts = [`${t.days_per_week} ${t.days_per_week === 1 ? 'day' : 'days'} a week`, `${t.weeks} ${t.weeks === 1 ? 'week' : 'weeks'}`]
  if (exerciseCount != null) parts.push(`${exerciseCount} ${exerciseCount === 1 ? 'exercise' : 'exercises'}`)
  return parts.join(' · ')
}
