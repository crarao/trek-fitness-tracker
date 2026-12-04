// "Copy one of <name>'s recent plans" in the client page's + New plan sheet (4 Dec).
// The client's last few plans that have started (one per week: the newest saved when a week has two),
// newest first, each with a short account of what was done: days done (same count as the plan cards),
// a ✓ / ✗ per workout day, which exercises were ticked or logged, and the week's heaviest sets.
// Pure: everything comes from data the client page already loads. Check: scripts/check-recent-plans.ts

import { planAdherence, type Adherence, type AdherencePlan, type AdherenceSession } from './adherence'
import { dayKey } from './plan-summary'
import { type PlanJson, planJsonOf, summarizeAny, daysInWeekOrder, exerciseDetail } from './plan-structure'
import { setsOf, heaviestSet, setsText, weightText, type SetEntry } from './exercise-logs'

export const RECENT_PLANS = 5
const TOP_LIFTS = 3

export type RecentPlanRow = AdherencePlan & { created_at?: string | null; workout_time?: string | null }
export type RecentSession = AdherenceSession & { id: string; exercises_done?: unknown }
export type RecentLog = {
  session_id: string
  exercise_id: string | null
  exercise_name: string
  sets: number | null
  reps: number | null
  weight: number | null
  set_details?: unknown
}

export type DayState = 'done' | 'missed' | 'upcoming'
export type RecentExercise = { name: string; planned: string; done: boolean; logged: string }
export type RecentDay = { day: string; focus: string; date: string; state: DayState; exercises: RecentExercise[] }
export type TopLift = { name: string; kg: number; reps: number | null }

export type RecentPlan<P extends RecentPlanRow = RecentPlanRow> = {
  plan: P
  json: PlanJson | null        // null = an older text-only plan (summary from its text, no day detail)
  weekStart: string            // YYYY-MM-DD
  weekEnd: string              // weekStart + 6
  current: boolean             // the week covers today
  adherence: Adherence | null  // "4 of 5 days done"
  days: RecentDay[]            // workout days in the week's order (structured plans only)
  labels: string[]             // "Mon · Push" for every workout day (text plans too)
  exerciseCount: number
  top: TopLift[]               // heaviest set per exercise in the week, heaviest first
}

// 'YYYY-MM-DD' + n days (date only, no timezone shift)
export function plusDays(iso: string, n: number): string {
  const [y, m, d] = iso.slice(0, 10).split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10)
}

const key = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '')

// One plan per week (the newest saved), started on or before today, newest week first, at most `limit`
export function pickRecentPlans<P extends RecentPlanRow>(plans: P[], today: string, limit = RECENT_PLANS): P[] {
  const byWeek = new Map<string, P>()
  for (const p of plans) {
    const week = p.week_start.slice(0, 10)
    if (week > today) continue
    const have = byWeek.get(week)
    if (!have || (p.created_at || '') > (have.created_at || '')) byWeek.set(week, p)
  }
  return [...byWeek.values()].sort((a, b) => b.week_start.localeCompare(a.week_start)).slice(0, limit)
}

// "40 kg × 6" / "40 kg"
export const liftText = (t: Pick<TopLift, 'kg' | 'reps'>) => `${weightText(t.kg)} kg${t.reps ? ` × ${t.reps}` : ''}`

export function recentPlans<P extends RecentPlanRow>(
  plans: P[], sessions: RecentSession[], logs: RecentLog[], today: string, limit = RECENT_PLANS,
): RecentPlan<P>[] {
  const logsBySession = new Map<string, RecentLog[]>()
  for (const l of logs) {
    const list = logsBySession.get(l.session_id)
    if (list) list.push(l); else logsBySession.set(l.session_id, [l])
  }

  return pickRecentPlans(plans, today, limit).map(plan => {
    const weekStart = plan.week_start.slice(0, 10)
    const weekEnd = plusDays(weekStart, 6)
    const json = planJsonOf(plan)
    const summary = summarizeAny(plan, weekStart)
    const linked = sessions.filter(s => s.weekly_plan_id === plan.id)

    // Workout days with their date in this week and what was done on them
    const days: RecentDay[] = []
    if (json) {
      daysInWeekOrder(json, weekStart).forEach((d, i) => {
        if (d.rest) return
        const date = plusDays(weekStart, i)
        const daySessions = linked.filter(s => dayKey(s.plan_day) === d.day)
        // Names ticked (exercises_done) and sets logged (exercise_logs) across the day's sessions
        const ticked = new Map<string, number>()
        for (const s of daySessions) {
          const done = (s.exercises_done as { done?: unknown } | null | undefined)?.done
          if (Array.isArray(done)) for (const n of done) if (typeof n === 'string') ticked.set(key(n), (ticked.get(key(n)) || 0) + 1)
        }
        const dayLogs = daySessions.flatMap(s => logsBySession.get(s.id) || [])
        const exercises = d.exercises.map(e => {
          const log = dayLogs.find(l => (e.exercise_id && l.exercise_id === e.exercise_id) || key(l.exercise_name) === key(e.name))
          const k = key(e.name)
          const tick = (ticked.get(k) || 0) > 0
          if (tick) ticked.set(k, ticked.get(k)! - 1)
          return { name: e.name, planned: exerciseDetail(e), done: tick || !!log, logged: log ? setsText(setsOf(log)) : '' }
        })
        const state: DayState = daySessions.length ? 'done' : date >= today ? 'upcoming' : 'missed'
        days.push({ day: d.day, focus: d.focus || 'Workout', date, state, exercises })
      })
    }

    // Heaviest set per exercise from sessions linked to this plan or dated inside its week
    const weekSessions = sessions.filter(s => s.weekly_plan_id === plan.id
      || (s.session_date.slice(0, 10) >= weekStart && s.session_date.slice(0, 10) <= weekEnd && !s.weekly_plan_id))
    const best = new Map<string, TopLift>()
    for (const s of weekSessions) {
      for (const l of logsBySession.get(s.id) || []) {
        const set: SetEntry | null = heaviestSet(setsOf(l))
        if (!set?.kg) continue
        const k = l.exercise_id || key(l.exercise_name)
        const have = best.get(k)
        if (!have || set.kg > have.kg || (set.kg === have.kg && (set.reps ?? 0) > (have.reps ?? 0))) {
          best.set(k, { name: l.exercise_name, kg: set.kg, reps: set.reps })
        }
      }
    }
    const top = [...best.values()].sort((a, b) => b.kg - a.kg).slice(0, TOP_LIFTS)

    return {
      plan, json, weekStart, weekEnd,
      current: weekStart <= today && today <= weekEnd,
      adherence: planAdherence(plan, sessions),
      days,
      labels: summary.days.filter(l => !/· Rest$|^Rest$/.test(l)),
      exerciseCount: summary.exercises,
      top,
    }
  })
}
