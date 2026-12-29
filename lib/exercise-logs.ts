// Weight / reps per exercise per session (public.exercise_logs, db/2026-11-05-exercise-logs.md, ROADMAP #80).
// One row per exercise per session: "Squat 3 × 10 @ 12 kg". v1: the coach saves them with "Mark done for
// <client>" (app/company/client/[id]); the client app doesn't log weights yet. kg only in the app.
//
// Rules here, so the page and scripts/check-exercise-logs.ts agree:
//  - pre-fill: the client's last log of the same exercise (by exercise_id, else by name / other names),
//    else the plan's own numbers read from its text ("3", "8–12", "20 kg")
//  - timed / distance exercises ("30 s", "1 km") get no weight row
//  - on save, a typed or AI name is matched to the library so the row stores the exercise's id
//  - monthly top weight and volume per exercise, and "+X% this month"

import { type Exercise, normalizeName, findExercise, nameKey } from './exercises'
import { type PlanExercise, setTargetsText } from './plan-structure'

export type ExerciseLog = {
  id: string
  session_id: string
  exercise_id: string | null
  exercise_name: string
  position: number
  sets: number | null
  reps: number | null
  weight: number | null
  unit: string
  set_details?: unknown  // [{kg, reps}] per set (17 Nov); read through setsOf()
  logged_by?: string | null // who saved it (read by the progress list's history, 19 Nov)
  as_planned?: boolean      // the plan's numbers, saved by the client's own tick and not checked by the coach yet (#152)
  created_at: string
}

// * so as_planned is read once supabase/migrations/20261229120000_as_planned_weights.sql has run
export const EXERCISE_LOG_COLUMNS = '*'

// What the coach sees and edits on a ticked exercise: one row per set (17 Nov; was one sets / reps / weight)
export type LogDraft = { sets: SetEntry[] }

// A log with the date of its session (from logged_sessions), so logs can be put in order and months
export type DatedLog = ExerciseLog & { session_date: string }

const MAX_SETS = 20
const MAX_REPS = 200
const MAX_WEIGHT = 1000

// ---- Sets (17 Nov: a weight and reps per set) ----

// One set: kg null = bodyweight / no weight; reps null = not entered
export type SetEntry = { kg: number | null; reps: number | null }

const posNum = (v: unknown): number | null => {
  const n = typeof v === 'string' ? Number(v) : v
  return typeof n === 'number' && isFinite(n) && n > 0 ? n : null
}

// The sets of any logged exercise, old or new. New rows keep them in set_details as [{kg, reps}]
// ({weight, reps} is read too); old rows have one sets / reps / weight, which becomes that many equal sets
// (no sets count = one set). Every reader goes through this.
export function setsOf(entry: { set_details?: unknown; sets?: number | null; reps?: number | null; weight?: number | null }): SetEntry[] {
  if (Array.isArray(entry.set_details)) {
    const out = entry.set_details.flatMap(x => {
      if (!x || typeof x !== 'object') return []
      const o = x as Record<string, unknown>
      const kg = posNum(o.kg ?? o.weight)
      const reps = posNum(o.reps)
      return kg == null && reps == null ? [] : [{ kg, reps: reps == null ? null : Math.round(reps) }]
    })
    if (out.length) return out.slice(0, MAX_SETS)
  }
  const kg = posNum(entry.weight)
  const reps = posNum(entry.reps)
  if (kg == null && reps == null && !entry.sets) return []
  const n = Math.max(1, Math.min(MAX_SETS, Math.round(entry.sets || 1)))
  return Array.from({ length: n }, () => ({ kg, reps }))
}

// The heaviest set (ties: more reps); with no weights, the set with the most reps. null for no sets.
export function heaviestSet(sets: SetEntry[]): SetEntry | null {
  let best: SetEntry | null = null
  for (const s of sets) {
    if (!best || (s.kg ?? 0) > (best.kg ?? 0) || ((s.kg ?? 0) === (best.kg ?? 0) && (s.reps ?? 0) > (best.reps ?? 0))) best = s
  }
  return best
}

// Σ kg × reps over the sets that have both
export const setsVolume = (sets: SetEntry[]) => Math.round(sets.reduce((n, s) => n + (s.kg && s.reps ? s.kg * s.reps : 0), 0) * 10) / 10

// ---- Reading the plan's text ----

// Reps / time written as a duration or a distance: "30 s", "45 sec", "2 min", "1 km", "400 m", "20 min walk"
const TIMED = /\d\s*(s|sec|secs|second|seconds|min|mins|minute|minutes|h|hr|hrs|hour|hours|m|km|kms|mi|mile|miles|meter|meters|metre|metres|steps|laps?)\b/i

export function isTimedOrDistance(e: Pick<PlanExercise, 'reps' | 'sets'>): boolean {
  return TIMED.test(e.reps || '') || TIMED.test(e.sets || '')
}

const firstInt = (text: string | null | undefined): number | null => {
  const m = (text || '').match(/\d+/)
  return m ? Number(m[0]) : null
}

// "3" → 3, "3 sets" → 3, "" → null
export function parseSets(text: string | null | undefined): number | null {
  const n = firstInt(text)
  return n && n >= 1 && n <= MAX_SETS ? n : null
}

// "10" → 10, "8–12" → 8 (the low end), "12 each side" → 12, "30 s" / "AMRAP" / "" → null
export function parseReps(text: string | null | undefined): number | null {
  if (!text || TIMED.test(text)) return null
  const n = firstInt(text)
  return n && n >= 1 && n <= MAX_REPS ? n : null
}

// "20 kg" → 20, "12.5kg" → 12.5, "20" → 20, "2 x 10 kg" → 10, "45 lb" → 20 (to kg, nearest 0.5),
// "bodyweight" / "BW" / "RPE 7" / "" → null
export function parseWeight(text: string | null | undefined): number | null {
  const t = (text || '').toLowerCase().replace(',', '.')
  if (!t.trim() || /rpe|rir|%|body\s*weight|\bbw\b/.test(t)) return null
  const unit = t.match(/(\d+(?:\.\d+)?)\s*(kg|kgs|kilo|kilos|lb|lbs|pound|pounds)\b/)
  if (unit) {
    const n = Number(unit[1])
    const kg = /^(lb|lbs|pound|pounds)$/.test(unit[2]) ? Math.round((n * 0.45359237) * 2) / 2 : n
    return kg > 0 && kg <= MAX_WEIGHT ? kg : null
  }
  if (!/^\s*\d+(?:\.\d+)?\s*$/.test(t)) return null
  const n = Number(t)
  return n > 0 && n <= MAX_WEIGHT ? n : null
}

// ---- Matching names to the library ----

const squash = (s: string) => normalizeName(s).replace(/ /g, '')

// The library exercise a plan name means: same name, else one of its other names (spaces and dashes
// ignored: "Lat Pull-Down" = "lat pulldown"). The gym's own exercise wins over the starter list,
// active over archived. null when nothing matches exactly (no guessing).
export function matchExercise(name: string, library: Exercise[]): Exercise | null {
  const key = squash(name)
  if (!key) return null
  const rank = (e: Exercise) => (e.is_archived ? 2 : 0) + (e.company_id ? 0 : 1)
  const byName = library.filter(e => squash(e.name) === key)
  if (byName.length) return [...byName].sort((a, b) => rank(a) - rank(b))[0]
  const byAlias = library.filter(e => (e.aliases || []).some(a => squash(a) === key))
  return byAlias.length ? [...byAlias].sort((a, b) => rank(a) - rank(b))[0] : null
}

// The id to save for a plan exercise: the plan's own id when it is in the viewer's library (starter list
// or this gym, which is what the database allows), else the library match by name, else null.
export function resolveExerciseId(e: Pick<PlanExercise, 'name' | 'exercise_id'>, library: Exercise[]): string | null {
  if (e.exercise_id && library.some(x => x.id === e.exercise_id)) return e.exercise_id
  return matchExercise(e.name, library)?.id ?? null
}

// All the names one exercise goes by (squashed), for matching logs saved without an id
function namesFor(name: string, id: string | null, library: Exercise[]): Set<string> {
  const out = new Set<string>([squash(name)])
  const ex = (id && library.find(x => x.id === id)) || matchExercise(name, library)
  if (ex) {
    out.add(squash(ex.name))
    for (const a of ex.aliases || []) out.add(squash(a))
  }
  out.delete('')
  return out
}

// ---- Pre-fill ----

// Newest first: later session date, then later saved
export function sortNewestFirst<T extends { session_date: string; created_at: string }>(logs: T[]): T[] {
  return [...logs].sort((a, b) => b.session_date.localeCompare(a.session_date) || b.created_at.localeCompare(a.created_at))
}

// The client's last log of this exercise: same exercise_id, else the same name or one of its other names
export function lastLogFor(e: Pick<PlanExercise, 'name' | 'exercise_id'>, logs: DatedLog[], library: Exercise[]): DatedLog | null {
  const id = e.exercise_id || matchExercise(e.name, library)?.id || null
  const names = namesFor(e.name, id, library)
  for (const l of sortNewestFirst(logs)) {
    if (id && l.exercise_id === id) return l
    if (names.has(squash(l.exercise_name))) return l
  }
  return null
}

// Starting set rows for a ticked exercise: as many rows as the plan's sets (3 when it doesn't say), each
// from the same set of the last log (its last set repeated when it had fewer), else the plan's reps / weight.
// Timed / distance exercises: empty rows (they get no weight row on screen).
export function prefill(e: PlanExercise, last: Pick<ExerciseLog, 'sets' | 'reps' | 'weight' | 'set_details'> | null): LogDraft {
  const count = Math.min(MAX_SETS, parseSets(e.sets) ?? 3)
  if (isTimedOrDistance(e)) return { sets: Array.from({ length: count }, () => ({ kg: null, reps: null })) }
  const lastSets = last ? setsOf(last) : []
  // The plan sets a weight / reps per set (17 Nov): the rows start from those only the first time. Once the
  // client has a log, last time's sets win (4 Dec, Anand: "as planned" = what they did last time); the
  // targets are shown as a hint over the rows (targetHint).
  if (e.set_targets?.length && !lastSets.length) return { sets: e.set_targets.slice(0, MAX_SETS).map(t => ({ kg: t.kg, reps: t.reps })) }
  const plan: SetEntry = { kg: parseWeight(e.weight), reps: parseReps(e.reps) }
  return {
    sets: Array.from({ length: count }, (_, i) => ({ ...(lastSets.length ? lastSets[Math.min(i, lastSets.length - 1)] : plan) })),
  }
}

// The line over the set rows when the client has never logged this exercise (17 Dec): the rows then start
// from the plan's weight (a template's starting weight), else they are empty
export function firstTimeText(e: Pick<PlanExercise, 'weight' | 'set_targets' | 'reps' | 'sets'>): string {
  const fromPlan = !isTimedOrDistance(e) && (parseWeight(e.weight) != null || (e.set_targets || []).some(t => t.kg != null))
  return fromPlan ? 'First time · starting weight from the plan' : 'First time logging this exercise'
}

// "Target 20 kg × 10 · 25 kg × 8" over the set rows when the plan has per-set targets and the rows were
// filled from the last log instead (4 Dec). '' when there is nothing to show.
export function targetHint(e: Pick<PlanExercise, 'set_targets'>, fromLastLog: boolean): string {
  return fromLastLog && e.set_targets?.length ? `Target ${setTargetsText(e.set_targets)}` : ''
}

// A draft kept on the phone, old or new: { sets: [{kg, reps}] }, or the old { sets, reps, weight } (17 Nov)
// turned into set rows. null when there is nothing in it.
export function asLogDraft(raw: unknown): LogDraft | null {
  if (!raw || typeof raw !== 'object') return null
  const r = raw as { sets?: unknown; reps?: number | null; weight?: number | null }
  if (Array.isArray(r.sets)) {
    const sets = r.sets.flatMap(x => {
      if (!x || typeof x !== 'object') return []
      const o = x as Record<string, unknown>
      return [{ kg: posNum(o.kg ?? o.weight), reps: posNum(o.reps) }]
    }).slice(0, MAX_SETS)
    return sets.length ? { sets } : null
  }
  const sets = setsOf({ sets: typeof r.sets === 'number' ? r.sets : null, reps: r.reps ?? null, weight: r.weight ?? null })
  return sets.length ? { sets } : null
}

// Every exercise's draft of one day, read from the phone (old drafts converted)
export function asDayDrafts(raw: unknown): Record<number, LogDraft> {
  if (!raw || typeof raw !== 'object') return {}
  return Object.fromEntries(Object.entries(raw as Record<string, unknown>).flatMap(([k, v]) => {
    const d = asLogDraft(v)
    return d && /^\d+$/.test(k) ? [[Number(k), d]] : []
  }))
}

// Sets counted in the Save bar and saved: rows with reps (kg is optional, for bodyweight)
export const filledSets = (d: LogDraft | null | undefined) => (d?.sets || []).filter(s => s.reps != null)

// One set row changed (4 Dec). A change to set 1 also goes to every set below whose value was still the same
// as set 1's old one (so "40 → 42.5" on set 1 moves a straight 3 × 40 kg to 3 × 42.5 kg); a set edited on its
// own keeps its value. Changes to other sets touch only that set. kg and reps are followed separately.
export function flowDown(rows: SetEntry[], j: number, patch: Partial<SetEntry>): SetEntry[] {
  const first = rows[0]
  return rows.map((r, k) => {
    if (k === j) return { ...r, ...patch }
    if (j !== 0 || k === 0) return r
    const next = { ...r }
    if ('kg' in patch && r.kg === first.kg) next.kg = patch.kg ?? null
    if ('reps' in patch && r.reps === first.reps) next.reps = patch.reps ?? null
    return next
  })
}

// −/+ on weight: 1 kg steps below 10 kg, 2.5 kg from 10 kg. Never below 0 (0 = bodyweight / empty).
export function stepWeight(w: number | null, dir: 1 | -1): number | null {
  const cur = w ?? 0
  if (dir === 1) {
    const step = cur < 10 ? 1 : 2.5
    return Math.min(MAX_WEIGHT, round1(cur + step))
  }
  const step = cur <= 10 ? 1 : 2.5
  const next = round1(cur - step)
  return next > 0 ? next : null
}

const round1 = (n: number) => Math.round(n * 10) / 10

// Number as typed into a box: "12.5" → 12.5, "" / "abc" → null, clamped to the allowed range
export function numberFromInput(text: string, kind: 'sets' | 'reps' | 'weight'): number | null {
  const t = text.replace(',', '.').trim()
  if (!t) return null
  const n = kind === 'weight' ? Number(t) : Math.round(Number(t))
  if (!isFinite(n) || n <= 0) return null
  const max = kind === 'sets' ? MAX_SETS : kind === 'reps' ? MAX_REPS : MAX_WEIGHT
  return kind === 'weight' ? Math.min(max, round1(n)) : Math.min(max, n)
}

// ---- Saving ----

export type LogInsert = {
  session_id: string
  client_id: string
  company_id: string
  exercise_id: string | null
  exercise_name: string
  position: number
  sets: number | null
  reps: number | null
  weight: number | null
  unit: 'kg'
  set_details: SetEntry[]
  logged_by: string
}

// Rows for the ticked exercises of a day. Exercises with nothing filled in, and timed / distance ones,
// are left out (the tick itself is saved in logged_sessions.exercises_done as before).
// ---- Weights added afterwards (29 Dec, #152) ----
// A PT client ticks exercises done in their own app, which saves no weights. The coach adds them to that same
// session later, starting from the plan's numbers.
// Positions of the day's exercises done in a session but with no log of it (timed / distance ones left out)
export function withoutWeights(exercises: PlanExercise[], done: number[], sessionLogs: Pick<ExerciseLog, 'exercise_name'>[]): number[] {
  const logged = sessionLogs.map(l => nameKey(l.exercise_name))
  return [...done].sort((a, b) => a - b).filter(i => {
    const e = exercises[i]
    if (!e || isTimedOrDistance(e)) return false
    const k = logged.indexOf(nameKey(e.name))
    if (k < 0) return true
    logged.splice(k, 1) // the same exercise twice in a day: one log covers one of them
    return false
  })
}
// "Done as the coach planned": the plan's sets, also when there is an earlier log. The last log is used only
// when the plan has no reps to start from, or no weight for an exercise last done with one.
export function plannedSets(e: PlanExercise, last: Parameters<typeof prefill>[1]): LogDraft {
  const planned = prefill(e, null)
  const lastHasKg = !!last && setsOf(last).some(s => s.kg)
  const usable = filledSets(planned).length > 0 && (planned.sets.some(s => s.kg) || !lastHasKg)
  return usable || !last ? planned : prefill(e, last)
}

// What a PT client's own tick saves: exactly the plan's sets, never a guess. An exercise with no reps in the plan,
// or no weight when it isn't known to be a bodyweight one, is left for the coach to add.
export function asPlannedSets(e: PlanExercise, library: Exercise[]): LogDraft | null {
  if (isTimedOrDistance(e)) return null
  const draft = prefill(e, null)
  const sets = filledSets(draft)
  if (!sets.length) return null
  if (sets.every(s => s.kg)) return draft
  const id = resolveExerciseId(e, library)
  return library.find(x => x.id === id)?.equipment === 'bodyweight' ? draft : null
}
// The day's exercises whose log is still "as planned" (position in the day → its log), for the coach to correct
export function asPlannedLogs<T extends Pick<ExerciseLog, 'exercise_name' | 'position' | 'as_planned'>>(exercises: PlanExercise[], done: number[], sessionLogs: T[]): Map<number, T> {
  const left = sessionLogs.filter(l => l.as_planned)
  const out = new Map<number, T>()
  for (const i of [...done].sort((a, b) => a - b)) {
    if (!exercises[i]) continue
    const same = left.filter(l => nameKey(l.exercise_name) === nameKey(exercises[i].name))
    const log = same.find(l => l.position === i) ?? same[0]
    if (log) { out.set(i, log); left.splice(left.indexOf(log), 1) }
  }
  return out
}

export function rowsToSave(args: {
  exercises: PlanExercise[]
  ticked: number[]
  drafts: Record<number, LogDraft>
  sessionId: string
  clientId: string
  companyId: string
  loggedBy: string
  library: Exercise[]
}): LogInsert[] {
  const { exercises, ticked, drafts, sessionId, clientId, companyId, loggedBy, library } = args
  const out: LogInsert[] = []
  for (const i of [...ticked].sort((a, b) => a - b)) {
    const e = exercises[i]
    if (!e || isTimedOrDistance(e)) continue
    // Rows without reps are left out; kg is optional (bodyweight). Max 20 sets.
    const sets = filledSets(drafts[i]).slice(0, MAX_SETS).map(s => ({ kg: s.kg, reps: s.reps }))
    if (!sets.length) continue
    // The fixed columns keep a summary (17 Nov): sets = how many, reps / weight = the heaviest set
    const top = heaviestSet(sets)
    out.push({
      session_id: sessionId, client_id: clientId, company_id: companyId,
      exercise_id: resolveExerciseId(e, library),
      exercise_name: e.name.trim().slice(0, 120),
      position: i,
      sets: sets.length, reps: top?.reps ?? null, weight: top?.kg ?? null,
      set_details: sets,
      unit: 'kg', logged_by: loggedBy,
    })
  }
  return out
}

// ---- Showing ----

// 12 → "12", 12.5 → "12.5"
export const weightText = (w: number) => (Number.isInteger(w) ? String(w) : String(round1(w)))

// Same sets throughout: "3×10 @ 12 kg", "3×10", "3 sets @ 12 kg", "10 reps", "@ 12 kg".
// Different sets (17 Nov): "5 kg × 3 · 7 kg × 4 · 12 reps". "" for nothing.
export function setsText(sets: SetEntry[]): string {
  if (!sets.length) return ''
  const same = sets.every(s => s.kg === sets[0].kg && s.reps === sets[0].reps)
  if (same) {
    const n = sets.length, { kg, reps } = sets[0]
    const vol = n > 1 && reps ? `${n}×${reps}` : n > 1 ? `${n} sets` : reps ? `${reps} reps` : ''
    return [vol, kg ? `@ ${weightText(kg)} kg` : ''].filter(Boolean).join(' ')
  }
  return sets.map(s => (s.kg && s.reps ? `${weightText(s.kg)} kg × ${s.reps}` : s.kg ? `${weightText(s.kg)} kg` : `${s.reps} reps`)).join(' · ')
}

export function logDetail(l: Pick<ExerciseLog, 'sets' | 'reps' | 'weight'> & { set_details?: unknown }): string {
  return setsText(setsOf(l))
}

// "Squat 3×10 @ 12 kg"
export const logLine = (l: Pick<ExerciseLog, 'exercise_name' | 'sets' | 'reps' | 'weight'> & { set_details?: unknown }) =>
  [l.exercise_name, logDetail(l)].filter(Boolean).join(' ')

// ---- Progress by month or by week ----

// A period is a month ("2026-11") or a Monday week ("2026-11-02", like lib/weekly-totals.ts)
export type Period = 'month' | 'week'
// topWeight = the heaviest set's kg, topReps = its reps ("40 kg × 6"); volume = Σ kg × reps over every set (17 Nov)
export type PeriodPoint = { period: string; topWeight: number | null; topReps: number | null; volume: number; logs: number }
export type ExerciseProgress = {
  key: string          // "id:<uuid>" or "name:<normalised name>"
  name: string         // the latest name used
  logs: number
  points: PeriodPoint[] // oldest first, only periods with logs
}

// One key per exercise: the library id from the log, else the exercise its name means (findExercise:
// same key as a name or alias, or the same words reordered; a typo is never guessed), else nameKey(name).
// "Barbel" joins "Barbell" once "barbel" is one of its aliases (db/2026-11-17-exercise-cleanup.md).
export function progressKey(l: Pick<ExerciseLog, 'exercise_id' | 'exercise_name'>, library: Exercise[]): string {
  const id = l.exercise_id || findExercise(l.exercise_name, library, { close: false })?.exercise.id
  return id ? `id:${id}` : `name:${nameKey(l.exercise_name)}`
}

// Monday of the week a date falls in. Plain date arithmetic in UTC on the YYYY-MM-DD string, so the
// viewer's timezone can't move it a day (same result as mondayOf in lib/weekly-totals.ts).
export function weekOf(date: string): string {
  const [y, m, d] = date.slice(0, 10).split('-').map(Number)
  const t = new Date(Date.UTC(y, m - 1, d))
  t.setUTCDate(t.getUTCDate() - ((t.getUTCDay() + 6) % 7))
  return t.toISOString().slice(0, 10)
}

export const periodOf = (date: string, by: Period) => (by === 'month' ? date.slice(0, 7) : weekOf(date))

// Per exercise and period: top weight (heaviest logged) and volume (sets × reps × weight, only rows
// with all three). Exercises with the most logs first.
export function progressBy(logs: DatedLog[], library: Exercise[], by: Period): ExerciseProgress[] {
  const groups = new Map<string, { name: string; latest: string; logs: number; points: Map<string, PeriodPoint> }>()
  const keys = new Map<string, string>() // name → key, so each name is matched once
  for (const l of logs) {
    const memo = `${l.exercise_id ?? ''}|${l.exercise_name}`
    const key = keys.get(memo) ?? progressKey(l, library)
    keys.set(memo, key)
    const period = periodOf(l.session_date, by)
    const g = groups.get(key) ?? { name: l.exercise_name, latest: '', logs: 0, points: new Map() }
    const stamp = `${l.session_date} ${l.created_at}`
    if (stamp > g.latest) { g.latest = stamp; g.name = l.exercise_name }
    g.logs++
    const p = g.points.get(period) ?? { period, topWeight: null, topReps: null, volume: 0, logs: 0 }
    p.logs++
    // Every set counts (old rows through setsOf: equal sets)
    const sets = setsOf(l)
    const top = heaviestSet(sets.filter(s => s.kg))
    if (top?.kg && (p.topWeight == null || top.kg > p.topWeight || (top.kg === p.topWeight && (top.reps ?? 0) > (p.topReps ?? 0)))) {
      p.topWeight = top.kg
      p.topReps = top.reps
    }
    p.volume = round1(p.volume + setsVolume(sets))
    g.points.set(period, p)
    groups.set(key, g)
  }
  return [...groups.entries()]
    // The clean name from the library when the exercise is in it, else the latest name typed
    .map(([key, g]) => ({
      key, name: (key.startsWith('id:') && library.find(e => e.id === key.slice(3))?.name) || g.name, logs: g.logs,
      points: [...g.points.values()].sort((a, b) => a.period.localeCompare(b.period)),
    }))
    .sort((a, b) => b.logs - a.logs || a.name.localeCompare(b.name))
}

export const monthlyProgress = (logs: DatedLog[], library: Exercise[]) => progressBy(logs, library, 'month')
export const weeklyProgress = (logs: DatedLog[], library: Exercise[]) => progressBy(logs, library, 'week')

// "+X% this month" / "this week": this period's top weight vs the last earlier period with a weight.
// null when there is no weight this period or nothing earlier to compare with.
export function changeThisPeriod(p: ExerciseProgress, current: string): number | null {
  const cur = p.points.find(m => m.period === current)?.topWeight
  if (!cur) return null
  const prev = [...p.points].reverse().find(m => m.period < current && m.topWeight)?.topWeight
  if (!prev) return null
  return Math.round(((cur - prev) / prev) * 100)
}
export const changeThisMonth = changeThisPeriod

// "+14%", "−5%", "0%"
export const changeText = (pct: number) => (pct > 0 ? `+${pct}%` : pct < 0 ? `−${Math.abs(pct)}%` : '0%')

// The last `count` months up to `thisMonth` ("2026-11"), oldest first: ["2026-06", …, "2026-11"]
export function lastMonths(thisMonth: string, count: number): string[] {
  const [y, m] = thisMonth.split('-').map(Number)
  const out: string[] = []
  for (let i = count - 1; i >= 0; i--) {
    const d = new Date(Date.UTC(y, m - 1 - i, 1))
    out.push(`${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`)
  }
  return out
}

// The last `count` Monday weeks up to the week of `date`, oldest first
export function lastWeeks(date: string, count: number): string[] {
  const [y, m, d] = weekOf(date).split('-').map(Number)
  const out: string[] = []
  for (let i = count - 1; i >= 0; i--) out.push(new Date(Date.UTC(y, m - 1, d - 7 * i)).toISOString().slice(0, 10))
  return out
}

// Top weight per period for a chart (null = no weight then, drawn as a gap)
export function topWeightSeries(p: ExerciseProgress, periods: string[]): (number | null)[] {
  return periods.map(x => p.points.find(pt => pt.period === x)?.topWeight ?? null)
}

// Exercises with a weight in any of these periods, most logs in them first
export function withWeightIn(progress: ExerciseProgress[], periods: string[]): ExerciseProgress[] {
  const set = new Set(periods)
  const count = (p: ExerciseProgress) => p.points.filter(x => set.has(x.period)).reduce((n, x) => n + x.logs, 0)
  return progress
    .filter(p => p.points.some(x => set.has(x.period) && x.topWeight))
    .sort((a, b) => count(b) - count(a) || a.name.localeCompare(b.name))
}

// ---- PDF report: "Strength by exercise" ----

export type StrengthRow = {
  name: string
  values: (number | null)[] // top weight per table month (null = "—")
  reps: (number | null)[]   // reps of that heaviest set ("40 × 6"), per table month
  start: string             // first month with a weight in the chart window ("2026-09")
  sinceStart: number | null // latest month with a weight vs `start`, whole % (null when `first`)
  first: boolean            // only one month with a weight in the chart window: "New"
  trend: (number | null)[] | null // top weight per month from `start` to the report month (null = gap); null under 2 points
}
export type StrengthReport = {
  months: string[]          // table months, oldest first ("2026-09", "2026-10", "2026-11")
  since: string | null      // every row starts in this month: header "Since Sep"; else null ("Progress")
  rows: StrengthRow[]
  chart: { name: string; months: string[]; data: (number | null)[] } | null // months start at its first weight
}

// Months of `window` from the first one where this exercise has a weight (leading empty months left out)
export function fromFirstWeight(p: ExerciseProgress, window: string[]): string[] {
  const i = window.findIndex(m => p.points.some(x => x.period === m && x.topWeight))
  return i < 0 ? [] : window.slice(i)
}

// "Since start": top weight in the latest month with a weight vs the first month with a weight, both
// inside `window`. Not affected by a light, partly done current month the way "vs last month" is.
// null when there is only one month with a weight (nothing to compare with).
export function changeSinceStart(p: ExerciseProgress, window: string[]): number | null {
  const set = new Set(window)
  const withWeight = p.points.filter(x => set.has(x.period) && x.topWeight)
  if (withWeight.length < 2) return null
  const first = withWeight[0].topWeight!, last = withWeight[withWeight.length - 1].topWeight!
  return Math.round(((last - first) / first) * 100)
}

// Up to `rows` exercises with a weight in the last `months` months (most logged first), each with its
// change since its first month and a small trend line over `chartMonths` months, and a line chart of
// the most logged one when it has at least two months to show. Chart and trend lines start at the
// exercise's first month with a weight.
// Only logs up to `upTo` (the report week's last day) count. null when there is nothing to show.
export function strengthReport(
  logs: DatedLog[], library: Exercise[], upTo: string,
  opts: { months?: number; rows?: number; chartMonths?: number } = {},
): StrengthReport | null {
  const thisMonth = upTo.slice(0, 7)
  const months = lastMonths(thisMonth, opts.months ?? 3)
  const progress = withWeightIn(monthlyProgress(logs.filter(l => l.session_date.slice(0, 10) <= upTo), library), months)
    .slice(0, opts.rows ?? 6)
  if (!progress.length) return null
  const chartMonths = lastMonths(thisMonth, Math.max(opts.chartMonths ?? 6, months.length))
  const rows = progress.map(p => {
    const own = fromFirstWeight(p, chartMonths)
    const trend = topWeightSeries(p, own)
    const points = trend.filter(v => v != null).length
    return {
      name: p.name, values: topWeightSeries(p, months), start: own[0],
      reps: months.map(m => p.points.find(x => x.period === m)?.topReps ?? null),
      sinceStart: changeSinceStart(p, chartMonths), first: points === 1, trend: points >= 2 ? trend : null,
    }
  })
  const since = rows.some(r => !r.first) && rows.every(r => r.start === rows[0].start) ? rows[0].start : null
  const chartOwn = fromFirstWeight(progress[0], chartMonths)
  const data = topWeightSeries(progress[0], chartOwn)
  const chart = data.filter(v => v != null).length >= 2 ? { name: progress[0].name, months: chartOwn, data } : null
  return { months, since, rows, chart }
}
