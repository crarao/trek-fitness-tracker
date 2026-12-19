'use client'

// Starter plan templates (17 Dec 2026, lib/plan-templates.ts). Two bottom sheets for the client page's Plans tab:
//   * PlanTemplateSheet: "Start from a template" → pick a programme → start date + weekdays → preview the weeks →
//     Apply copies its days into the client's weekly_plans (asking first when plans already cover those dates).
//     With `self` (19 Dec) a self-training member starts their own plan from a template in the client app
//     (components/self-training/MyPlan.tsx): they pick this week or a later one, each template week becomes a new
//     own plan from its Monday (selfApplyActions; nothing edited), and the last week repeats until they change it.
//   * SaveTemplateSheet: "Save as my gym's template" from one of the client's plans (a 1-week template).
// The template tables are probed when the sheet opens: an error = the SQL hasn't run yet ("not set up yet").

import { useEffect, useState } from 'react'
import { supabase } from '@/lib/supabase'
import { type Country, formatDate, localDateIso } from '@/lib/locale'
import { WEEKDAYS, planToText, type PlanExercise, type PlanJson, type Weekday } from '@/lib/plan-structure'
import {
  type PlanTemplate, type TemplateDay, type ExistingPlan, type TemplateLevel, TEMPLATE_COLUMNS, TEMPLATE_DAY_COLUMNS,
  TEMPLATE_LEVELS, levelLabel, sortTemplates, defaultWeekdays, nextMondayFrom, weekdaysProblem, startProblem,
  rangeEnd, scheduleTemplate, overlapping, applyActions, weekdayOf, selfStartProblem, selfApplyActions, templateFromPlan, templateNameProblem, weightedCount,
} from '@/lib/plan-templates'
import { plusDays, mondayOf, ownPlanOn } from '@/lib/self-training'

const sheetBox = 'relative w-full max-w-2xl bg-gray-900 border-t border-gray-800 rounded-t-3xl shadow-2xl max-h-[90vh] overflow-y-auto pb-[env(safe-area-inset-bottom)]'
const chip = (on: boolean) => `min-h-[44px] min-w-[48px] px-3 rounded-xl text-sm font-semibold border transition ${on ? 'bg-orange-500 border-orange-500 text-white' : 'bg-gray-800 border-gray-700 text-gray-300 hover:border-orange-500'}`
const primary = 'w-full min-h-[48px] bg-orange-500 hover:bg-orange-400 disabled:opacity-50 text-white text-sm font-semibold rounded-xl transition'
const secondary = 'w-full min-h-[44px] bg-gray-800 hover:bg-gray-700 text-white text-sm rounded-xl transition'

function Sheet({ title, onClose, children, testId }: { title: string; onClose: () => void; children: React.ReactNode; testId: string }) {
  return (
    <div className="fixed inset-0 z-[56] flex items-end justify-center" role="dialog" aria-modal="true" aria-label={title} data-testid={testId}>
      <div className="absolute inset-0 bg-black/70" onClick={onClose} aria-hidden="true" />
      <div className={sheetBox}>
        <div className="px-5 pt-4 pb-6">
          <div className="flex items-start gap-3 mb-3">
            <h2 className="flex-1 min-w-0 text-lg font-bold text-white pt-2">{title}</h2>
            <button type="button" onClick={onClose} aria-label="Close"
              className="w-11 h-11 -mr-2 flex items-center justify-center text-gray-400 hover:text-white rounded-xl hover:bg-gray-800 transition text-lg">✕</button>
          </div>
          {children}
        </div>
      </div>
    </div>
  )
}

type Step = 'list' | 'setup' | 'preview'

export default function PlanTemplateSheet({
  onClose, onApplied, clientId, clientFirstName, country, plans, workoutTime, self = false,
}: {
  onClose: () => void
  onApplied: (firstWeek: string, toast: string) => void
  clientId: string
  clientFirstName: string
  country: Country
  plans: ExistingPlan[]
  workoutTime: string
  // A self-training member starting their own plan (client app): weeks from a Monday, only new own plans
  self?: boolean
}) {
  const today = localDateIso()
  const thisMonday = mondayOf(today)
  const defaultStart = self ? thisMonday : nextMondayFrom(today)
  const [templates, setTemplates] = useState<PlanTemplate[] | null>(null)
  const [loadError, setLoadError] = useState('')
  const [step, setStep] = useState<Step>('list')
  const [picked, setPicked] = useState<PlanTemplate | null>(null)
  const [days, setDays] = useState<TemplateDay[] | null>(null)
  const [start, setStart] = useState('')
  const [weekdays, setWeekdays] = useState<Weekday[]>([])
  const [askReplace, setAskReplace] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  // The page mounts the sheet only while it is open, so every opening starts fresh at the list
  useEffect(() => {
    let live = true
    ;(async () => {
      const { data, error } = await supabase.from('plan_templates').select(TEMPLATE_COLUMNS).eq('archived', false).limit(200)
      if (!live) return
      if (error) { setLoadError('Plan templates aren’t set up yet.'); setTemplates([]); return }
      setLoadError('')
      setTemplates(sortTemplates((data || []) as PlanTemplate[]))
    })()
    return () => { live = false }
  }, [])

  const pick = async (t: PlanTemplate) => {
    setPicked(t); setDays(null); setError('')
    setStart(defaultStart)
    setWeekdays(defaultWeekdays(t.days_per_week))
    setStep('setup')
    const { data, error } = await supabase.from('plan_template_days').select(TEMPLATE_DAY_COLUMNS)
      .eq('template_id', t.id).order('week_no').order('day_no')
    if (error) { setError('Could not load the template: ' + error.message); return }
    setDays((data || []) as TemplateDay[])
  }

  const problem = picked ? ((self ? selfStartProblem(start, today) : startProblem(start, today)) || weekdaysProblem(weekdays, picked.days_per_week)) : null
  const end = picked && start ? rangeEnd(start, picked.weeks) : ''
  const schedule = picked && days && !problem ? scheduleTemplate(picked, days, start, weekdays) : []
  const clash = picked && start && !problem && !self ? overlapping(plans, start, end) : []
  // Self: the own plan in effect the week before the start keeps running until then
  const ownBefore = self && start && !problem ? ownPlanOn(plans, clientId, plusDays(start, -7)) : null

  const dm = (d: string) => formatDate(d, country, 'dayMonth')
  const wd = (d: string) => formatDate(d, country, 'weekday')

  const apply = async () => {
    if (!picked || !days || problem) return
    if (clash.length && !askReplace) { setAskReplace(true); return }
    setSaving(true); setError('')
    const actions = self ? selfApplyActions(picked, days, start, weekdays) : applyActions(picked, days, start, weekdays, plans, clientId)
    let done = 0
    for (const a of actions) {
      const fields = { plan_json: a.plan_json as PlanJson, plan_details: planToText(a.plan_json) }
      const res = a.kind === 'insert'
        ? await supabase.from('weekly_plans').insert({ client_id: clientId, week_start: a.week_start, workout_time: workoutTime || null, ...fields }).select('id')
        : await supabase.from('weekly_plans').update(fields).eq('id', a.id).eq('client_id', clientId).select('id')
      if (res.error || !res.data?.length) {
        setSaving(false)
        setError(`${done ? `${done} of ${actions.length} weeks were saved. ` : ''}Could not save the week of ${dm(a.week_start)}: ${res.error?.message || 'not allowed for your login'}`)
        onApplied(start, '')
        return
      }
      done++
    }
    setSaving(false)
    onApplied(start, self
      ? `✓ ${picked.name} is your plan from ${dm(start)}`
      : `✓ ${picked.name} set for ${clientFirstName}: ${schedule.length} days from ${dm(start)}`)
  }

  const groups = TEMPLATE_LEVELS.map(l => ({ ...l, list: (templates || []).filter(t => t.level === l.value) })).filter(g => g.list.length)

  return (
    <Sheet title={step === 'list' ? 'Start from a template' : picked?.name || ''} onClose={onClose} testId="template-sheet">
      {step === 'list' && (
        templates === null ? <p className="text-sm text-gray-400 py-6 text-center">Loading templates…</p>
        : loadError ? <p className="text-sm text-amber-300 py-4">{loadError}</p>
        : !templates.length ? <p className="text-sm text-gray-400 py-4">No templates yet.</p>
        : <div className="space-y-5" data-testid="template-list">
            {groups.map(g => (
              <div key={g.value}>
                <p className="text-xs text-gray-500 uppercase tracking-wider mb-2">{g.label}</p>
                <ul className="space-y-2">
                  {g.list.map(t => (
                    <li key={t.id}>
                      <button type="button" onClick={() => pick(t)} data-testid={`template-${t.days_per_week}-${t.level}`}
                        className="w-full min-h-[60px] text-left rounded-2xl border border-gray-700 bg-gray-800/60 hover:border-orange-500 px-4 py-3 transition">
                        <span className="flex items-center justify-between gap-3">
                          <span className="text-sm font-semibold text-white">{t.name}</span>
                          {t.company_id && <span className="text-[10px] uppercase tracking-wider text-teal-300 bg-teal-950/60 border border-teal-800 rounded px-1.5 py-0.5 shrink-0">Gym</span>}
                        </span>
                        <span className="block text-xs text-gray-400 mt-1">{t.days_per_week} days a week · {t.weeks} {t.weeks === 1 ? 'week' : 'weeks'}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
            <p className="text-xs text-gray-500">The days are copied into {self ? 'your' : `${clientFirstName}'s`} plan. Edit any day after; the template stays as it is.</p>
          </div>
      )}

      {step === 'setup' && picked && (
        <div data-testid="template-setup">
          <p className="text-xs text-gray-400">{levelLabel(picked.level)} · {picked.days_per_week} days a week · {picked.weeks} {picked.weeks === 1 ? 'week' : 'weeks'}</p>
          {picked.notes && <p className="text-xs text-gray-500 mt-1">{picked.notes}</p>}

          {self ? (
            <>
              <p className="text-xs text-gray-500 mt-5 mb-1.5 uppercase tracking-wider">Start</p>
              <div className="flex flex-wrap gap-2 mb-2" data-testid="template-self-start">
                {[thisMonday, plusDays(thisMonday, 7)].map((m, i) => (
                  <button key={m} type="button" aria-pressed={start === m} className={chip(start === m)} onClick={() => setStart(m)}>
                    {i === 0 ? 'This week' : 'Next week'} · from {dm(m)}
                  </button>
                ))}
              </div>
              {start && !problem && <p className="text-xs text-gray-400 mt-1">Week 1 is {dm(start)} – {dm(plusDays(start, 6))}. After week {picked.weeks}, week {picked.weeks} repeats until you change your plan.</p>}
            </>
          ) : (<>
          <label htmlFor="template-start" className="text-xs text-gray-500 mt-5 mb-1.5 block uppercase tracking-wider">Start date</label>
          <div className="flex gap-2 mb-2">
            <button type="button" className={chip(start === nextMondayFrom(today))} onClick={() => setStart(nextMondayFrom(today))}>
              {nextMondayFrom(today) === today ? 'Today (Mon)' : `Next Monday · ${dm(nextMondayFrom(today))}`}
            </button>
            {nextMondayFrom(today) !== today && <button type="button" className={chip(start === today)} onClick={() => setStart(today)}>Today</button>}
          </div>
          <input id="template-start" type="date" value={start} min={today} onChange={e => setStart(e.target.value)}
            className="w-full min-h-[44px] bg-gray-800 text-white rounded-xl px-4 py-2.5 outline-none focus:ring-2 focus:ring-orange-500 border border-gray-700 text-sm" />
          {start && !startProblem(start, today) && <p className="text-xs text-gray-400 mt-1">Covers {wd(start)} – {wd(end)} ({picked.weeks * 7} days)</p>}
          </>)}

          <p className="text-xs text-gray-500 mt-5 mb-1.5 uppercase tracking-wider">Training days ({weekdays.length} of {picked.days_per_week})</p>
          <div className="flex flex-wrap gap-2" data-testid="template-weekdays">
            {WEEKDAYS.map(d => (
              <button key={d} type="button" aria-pressed={weekdays.includes(d)} className={chip(weekdays.includes(d))}
                onClick={() => setWeekdays(w => (w.includes(d) ? w.filter(x => x !== d) : WEEKDAYS.filter(x => x === d || w.includes(x))))}>{d}</button>
            ))}
          </div>
          {problem && <p className="text-xs text-amber-300 mt-3">{problem}</p>}
          {error && <p className="text-xs text-red-400 mt-3">{error}</p>}

          <div className="space-y-2 mt-6">
            <button type="button" className={primary} disabled={!!problem || !days} onClick={() => { setAskReplace(false); setStep('preview') }} data-testid="template-preview-btn">
              {days ? 'Preview' : 'Loading…'}
            </button>
            <button type="button" className={secondary} onClick={() => setStep('list')}>Back to templates</button>
          </div>
        </div>
      )}

      {step === 'preview' && picked && (
        <div data-testid="template-preview">
          <p className="text-xs text-gray-400">{schedule.length} training days · {wd(start)} – {wd(end)}</p>
          <div className="space-y-4 mt-4">
            {Array.from({ length: picked.weeks }, (_, i) => i + 1).map(w => {
              const ws = plusDays(start, (w - 1) * 7)
              return (
                <div key={w}>
                  <p className="text-xs text-gray-500 uppercase tracking-wider mb-2">Week {w} · {dm(ws)} – {dm(plusDays(ws, 6))}</p>
                  <ul className="space-y-2">
                    {schedule.filter(s => s.week_no === w).map(s => (
                      <li key={s.date} className="rounded-xl bg-gray-800/60 border border-gray-800 px-3 py-2" data-testid="template-preview-day">
                        <p className="text-sm text-white font-semibold">{weekdayOf(s.date)} {dm(s.date)} · {s.title}</p>
                        <p className="text-xs text-gray-400 mt-0.5">{s.exercises.map(e => `${e.name} ${e.sets}×${e.reps}${e.weight ? ` @ ${e.weight}` : ''}`).join(' · ')}</p>
                      </li>
                    ))}
                  </ul>
                </div>
              )
            })}
          </div>

          {self && (
            <div className="mt-5 rounded-2xl border border-gray-700 bg-gray-800/60 p-4" data-testid="template-self-note">
              <p className="text-xs text-gray-300">
                {ownBefore
                  ? start === thisMonday
                    ? `This replaces your plan from this week. Past weeks keep the plan they had, and workouts you already logged stay.`
                    : `Your current plan stays until ${dm(plusDays(start, -1))}. From ${dm(start)} this programme takes over.`
                  : `Your plan starts ${start === thisMonday ? 'this week' : `on ${dm(start)}`}.`}
                {` After week ${picked.weeks} it repeats every week until you change it.`}
              </p>
            </div>
          )}
          {askReplace && clash.length > 0 && (
            <div className="mt-5 rounded-2xl border border-amber-700 bg-amber-950/40 p-4" data-testid="template-replace">
              <p className="text-sm font-semibold text-amber-200">Replace the plan for these dates?</p>
              <p className="text-xs text-amber-100/80 mt-1">
                {clientFirstName} already has {clash.length === 1 ? 'a plan' : `${clash.length} plans`} covering {dm(start)} – {dm(end)}:
                {' '}{clash.map(p => `week of ${dm(p.week_start.slice(0, 10))}`).join(', ')}.
                {' '}From {dm(start)} the template&apos;s days take over. Days before or after keep their plan, and sessions already logged stay as they are.
              </p>
            </div>
          )}
          {error && <p className="text-xs text-red-400 mt-3">{error}</p>}

          <div className="space-y-2 mt-6">
            <button type="button" className={primary} disabled={saving || !schedule.length} onClick={apply} data-testid="template-apply">
              {saving ? 'Saving…' : self ? 'Start this plan' : askReplace ? 'Replace and apply' : `Apply to ${clientFirstName}`}
            </button>
            <button type="button" className={secondary} disabled={saving} onClick={() => { setAskReplace(false); setStep('setup') }}>
              {askReplace ? 'Cancel' : 'Back'}
            </button>
          </div>
        </div>
      )}
    </Sheet>
  )
}

// "Save as my gym's template": the plan's workout days become a 1-week template of the viewer's gym
export function SaveTemplateSheet({
  plan, companyId, onClose, onSaved, loggedKg,
}: {
  plan: PlanJson | null
  companyId: string
  // The client's last logged weight of an exercise (heaviest set of the last log), kept as the template's kg
  loggedKg?: (e: PlanExercise) => number | null
  onClose: () => void
  onSaved: (toast: string) => void
}) {
  const [name, setName] = useState('')
  const [level, setLevel] = useState<TemplateLevel>('beginner')
  const [taken, setTaken] = useState<string[] | null>(null)
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  const shape = plan ? templateFromPlan(plan, loggedKg) : null
  const weighted = shape ? weightedCount(shape.days) : 0

  useEffect(() => {
    let live = true
    ;(async () => {
      const { data, error } = await supabase.from('plan_templates').select('name').eq('company_id', companyId).limit(500)
      if (!live) return
      if (error) { setError('Plan templates aren’t set up yet.'); setTaken([]); return }
      setTaken((data || []).map(r => r.name as string))
    })()
    return () => { live = false }
  }, [companyId])

  const save = async () => {
    if (!shape || taken === null) return
    const p = templateNameProblem(name, taken)
    if (p) { setError(p); return }
    setSaving(true); setError('')
    const { data, error } = await supabase.from('plan_templates')
      .insert({ company_id: companyId, name: name.trim(), level, days_per_week: shape.days_per_week, weeks: 1, notes: null })
      .select('id').single()
    if (error || !data) { setSaving(false); setError('Could not save: ' + (error?.message || 'not allowed for your login')); return }
    const { error: dayErr } = await supabase.from('plan_template_days').insert(shape.days.map(d => ({ template_id: data.id, ...d })))
    setSaving(false)
    if (dayErr) { setError('The template was added but its days could not be saved: ' + dayErr.message); return }
    onSaved(`✓ Saved “${name.trim()}” as a gym template`)
  }

  return (
    <Sheet title="Save as my gym’s template" onClose={onClose} testId="save-template-sheet">
      {!shape ? <p className="text-sm text-gray-400">This plan has no workout days with exercises to save.</p> : (
        <>
          <p className="text-xs text-gray-400">{shape.days_per_week} {shape.days_per_week === 1 ? 'day' : 'days'} a week, 1 week: {shape.days.map(d => d.title).join(' · ')}. {weighted ? `${weighted} ${weighted === 1 ? 'exercise keeps its' : 'exercises keep their'} weight (last logged, else planned) as the starting weight.` : 'No weights to keep.'}</p>
          <label htmlFor="template-name" className="text-xs text-gray-500 mt-5 mb-1.5 block uppercase tracking-wider">Name</label>
          <input id="template-name" value={name} onChange={e => setName(e.target.value)} maxLength={80} placeholder="e.g. Fat loss – 3 days"
            className="w-full min-h-[44px] bg-gray-800 text-white rounded-xl px-4 py-2.5 outline-none focus:ring-2 focus:ring-orange-500 border border-gray-700 text-sm" />
          <p className="text-xs text-gray-500 mt-5 mb-1.5 uppercase tracking-wider">Level</p>
          <div className="flex gap-2">
            {TEMPLATE_LEVELS.map(l => (
              <button key={l.value} type="button" aria-pressed={level === l.value} className={chip(level === l.value)} onClick={() => setLevel(l.value)}>{l.label}</button>
            ))}
          </div>
          {error && <p className="text-xs text-red-400 mt-3">{error}</p>}
          <div className="space-y-2 mt-6">
            <button type="button" className={primary} disabled={saving || taken === null} onClick={save} data-testid="save-template">{saving ? 'Saving…' : 'Save template'}</button>
            <button type="button" className={secondary} onClick={onClose}>Cancel</button>
          </div>
        </>
      )}
    </Sheet>
  )
}
