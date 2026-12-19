'use client'

// Plan templates (19 Dec 2026): the gym's own ready-made programmes, in one place. Owner, managers with the
// training switch and coaches (the same people the database lets write templates,
// supabase/migrations/20261217150000_plan_templates.sql). No SQL: the tables already exist on dev and Mumbai.
//
//   * Your gym's templates: + New template, Edit, Archive (never deleted, Rule #1), Restore.
//   * CoachBoard starter templates: read-only. View, or "Make my own copy" to change one.
//   * The builder: name, level, training days a week, number of weeks, a note; then each week's days with
//     their exercises (app/template-day-editor.tsx). "Copy week 1 to the other weeks" for repeating programmes.
// Templates are given to a client from the client's Plans tab (+ New plan → Start from a template), which
// copies the days into the client's plan: editing a template later never changes plans already given.
// Rules: lib/plan-templates.ts (draft*, copyName, templateSummary); check: scripts/check-plan-templates.ts.

import PageNav from '@/app/page-nav'
import TemplateDayEditor from '@/app/template-day-editor'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { supabase } from '@/lib/supabase'
import { isDojo } from '@/lib/labels'
import { staffCan } from '@/lib/staff-permissions'
import {
  type PlanTemplate, type TemplateDay, type TemplateDraft, type TemplateLevel, TEMPLATE_COLUMNS, TEMPLATE_DAY_COLUMNS,
  TEMPLATE_LEVELS, MAX_TEMPLATE_WEEKS, MAX_TEMPLATE_NOTES, levelLabel, sortTemplates, blankDraft, draftFrom, draftDay,
  dayKey, draftProblems, draftRows, copyWeekOneToAll, filledLaterWeeks, copyName, templateSummary,
} from '@/lib/plan-templates'

const card = 'bg-gray-900 border border-gray-800 rounded-2xl'
const inputCls = 'w-full min-h-[44px] bg-gray-800 text-white rounded-xl px-4 py-2.5 outline-none focus:ring-2 focus:ring-orange-500 border border-gray-700 text-sm placeholder:text-gray-500'
const chip = (on: boolean) => `min-h-[44px] min-w-[44px] px-3 rounded-xl text-sm font-semibold border transition ${on ? 'bg-orange-500 border-orange-500 text-white' : 'bg-gray-800 border-gray-700 text-gray-300 hover:border-orange-500'}`
const primary = 'w-full min-h-[48px] bg-orange-500 hover:bg-orange-400 disabled:opacity-50 text-white text-sm font-semibold rounded-xl transition'
const secondary = 'w-full min-h-[44px] bg-gray-800 hover:bg-gray-700 text-white text-sm rounded-xl transition'
const small = 'min-h-[40px] px-3 rounded-lg border text-xs font-medium transition'
const sectionTitle = 'text-xs text-gray-500 uppercase tracking-wider'

type Editing = { id: string | null; draft: TemplateDraft; saved: string; from?: string }

const exerciseCount = (days: TemplateDay[], t: PlanTemplate) =>
  days.filter(d => d.week_no <= t.weeks && d.day_no <= t.days_per_week).reduce((n, d) => n + (Array.isArray(d.exercises) ? d.exercises.length : 0), 0)

export default function TemplatesPage() {
  const router = useRouter()
  const [loading, setLoading] = useState(true)
  const [problem, setProblem] = useState('')
  const [companyId, setCompanyId] = useState<string | null>(null)
  const [canEdit, setCanEdit] = useState(false)
  const [templates, setTemplates] = useState<PlanTemplate[]>([])
  const [daysBy, setDaysBy] = useState<Record<string, TemplateDay[]>>({})
  const [viewing, setViewing] = useState<PlanTemplate | null>(null)
  const [viewWeek, setViewWeek] = useState(1)
  const [editing, setEditing] = useState<Editing | null>(null)
  const [week, setWeek] = useState(1)
  const [day, setDay] = useState(1)
  const [showArchived, setShowArchived] = useState(false)
  const [saving, setSaving] = useState(false)
  // After a Save was tried, the problems follow the draft live (fixing one takes it off the list);
  // a refusal from the database stays until the next Save
  const [tried, setTried] = useState(false)
  const [saveError, setSaveError] = useState('')
  const [toast, setToast] = useState<{ text: string; kind: 'success' | 'error' } | null>(null)
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const showToast = (text: string, kind: 'success' | 'error' = 'success') => {
    if (toastTimer.current) clearTimeout(toastTimer.current)
    setToast({ text, kind })
    toastTimer.current = setTimeout(() => setToast(null), 3000)
  }

  const load = async (cId: string) => {
    const { data, error } = await supabase.from('plan_templates').select(TEMPLATE_COLUMNS).limit(500)
    if (error) { setProblem('Plan templates aren’t set up for this account yet.'); return }
    const list = sortTemplates(((data || []) as PlanTemplate[]).filter(t => !t.company_id || t.company_id === cId))
    setTemplates(list)
    const ids = list.map(t => t.id)
    const by: Record<string, TemplateDay[]> = {}
    for (let i = 0; i < ids.length; i += 100) {
      const { data: days } = await supabase.from('plan_template_days').select(TEMPLATE_DAY_COLUMNS)
        .in('template_id', ids.slice(i, i + 100)).order('week_no').order('day_no').limit(5000)
      for (const d of (days || []) as TemplateDay[]) (by[d.template_id] ||= []).push(d)
    }
    setDaysBy(by)
  }

  useEffect(() => {
    let live = true
    ;(async () => {
      const { data: { session } } = await supabase.auth.getSession()
      const user = session?.user
      if (!user) { router.push('/login'); return }
      // * so staff_permissions (manager switches) is read once its column exists
      const { data: profile } = await supabase.from('profiles').select('*, companies:company_id(*)').eq('id', user.id).single()
      if (!live) return
      if (!profile?.company_id) { router.push('/login'); return }
      const co = (profile as unknown as { companies: { business_type?: string | null; client_module_enabled?: boolean | null } | null }).companies
      const role = (profile as { role?: string }).role
      if (isDojo(co?.business_type)) { setProblem('Dojos don’t use training plans, so there are no plan templates here.'); setLoading(false); return }
      if (!co?.client_module_enabled) { setProblem('The Training module is off for this account, so there are no plans or templates.'); setLoading(false); return }
      setCompanyId(profile.company_id as string)
      setCanEdit(role === 'coach' || staffCan(role, (profile as { staff_permissions?: unknown }).staff_permissions, 'training'))
      await load(profile.company_id as string)
      if (live) setLoading(false)
    })()
    return () => { live = false }
  }, [router])

  const own = useMemo(() => templates.filter(t => t.company_id), [templates])
  const ownActive = own.filter(t => !t.archived)
  const ownArchived = own.filter(t => t.archived)
  const starters = templates.filter(t => !t.company_id && !t.archived)

  // ---- Leaving the builder with unsaved changes ----
  const dirty = !!editing && JSON.stringify(editing.draft) !== editing.saved
  useEffect(() => {
    if (!dirty) return
    const warn = (e: BeforeUnloadEvent) => { e.preventDefault() }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [dirty])
  const okToLeave = () => !dirty || confirm('Your changes to this template aren’t saved. Leave without saving?')
  const closeEditor = () => { if (okToLeave()) { setEditing(null); setTried(false); setSaveError(''); window.scrollTo({ top: 0 }) } }

  const startEdit = (id: string | null, draft: TemplateDraft, from?: string) => {
    // A copy of a starter counts as unsaved; a blank new template doesn't until something is typed
    setEditing({ id, draft, saved: id || !from ? JSON.stringify(draft) : '', from })
    setWeek(1); setDay(1); setTried(false); setSaveError(''); setViewing(null)
    window.scrollTo({ top: 0 })
  }
  const setDraft = (change: (d: TemplateDraft) => TemplateDraft) => setEditing(e => (e ? { ...e, draft: change(e.draft) } : e))

  const takenNames = (exceptId: string | null) => own.filter(t => t.id !== exceptId).map(t => t.name)

  const save = async () => {
    if (!editing || !companyId || saving) return
    const { draft } = editing
    const found = draftProblems(draft, takenNames(editing.id))
    setTried(true); setSaveError('')
    if (found.length) return
    setSaving(true)
    const fields = {
      name: draft.name.trim(), level: draft.level, days_per_week: draft.days_per_week, weeks: draft.weeks,
      notes: draft.notes.trim() || null,
    }
    let id = editing.id
    const res = id
      ? await supabase.from('plan_templates').update(fields).eq('id', id).eq('company_id', companyId).select('id')
      : await supabase.from('plan_templates').insert({ company_id: companyId, ...fields }).select('id')
    if (res.error || !res.data?.length) {
      setSaving(false)
      setSaveError(res.error?.code === '23505' ? 'Your gym already has a template with this name.'
        : `Could not save: ${res.error?.message || 'not allowed for your login'}`)
      return
    }
    id = res.data[0].id as string
    const rows = draftRows(draft).map(r => ({ template_id: id, ...r }))
    const daysRes = await supabase.from('plan_template_days').upsert(rows, { onConflict: 'template_id,week_no,day_no' }).select('id')
    if (daysRes.error || (daysRes.data?.length ?? 0) < rows.length) {
      setSaving(false)
      // The template row is saved: Save again only retries the days
      setEditing(e => (e ? { ...e, id } : e))
      setSaveError(`The name and settings were saved, but the days were not: ${daysRes.error?.message || 'not allowed for your login'}. Tap Save again.`)
      await load(companyId)
      return
    }
    setSaving(false)
    await load(companyId)
    setEditing(null)
    window.scrollTo({ top: 0 })
    showToast(`✓ Saved “${fields.name}”. It’s now in Start from a template on every client’s Plans tab.`)
  }

  const setArchived = async (t: PlanTemplate, archived: boolean) => {
    if (!companyId) return
    if (archived && !confirm(`Archive “${t.name}”?\n\nIt will no longer be offered when starting a client’s plan. Plans already given to clients stay as they are. You can restore it any time.`)) return
    const { data, error } = await supabase.from('plan_templates').update({ archived }).eq('id', t.id).eq('company_id', companyId).select('id')
    if (error || !data?.length) { showToast(`Could not save: ${error?.message || 'not allowed for your login'}`, 'error'); return }
    await load(companyId)
    showToast(archived ? `“${t.name}” archived` : `“${t.name}” restored`)
  }

  const openEdit = (t: PlanTemplate) => startEdit(t.id, draftFrom(t, daysBy[t.id] || []))
  const openCopy = (t: PlanTemplate) => {
    const d = draftFrom(t, daysBy[t.id] || [])
    startEdit(null, { ...d, name: copyName(t.name, takenNames(null)) }, t.name)
  }

  // ---------------------------------------------------------------------------------------------
  if (loading) {
    return (
      <div className="min-h-screen bg-gray-950 text-white">
        <PageNav />
        <div className="max-w-2xl mx-auto px-4 py-6 space-y-3 animate-pulse">
          <div className="h-8 w-48 bg-gray-800 rounded" />
          <div className="h-24 bg-gray-900 rounded-2xl" />
          <div className="h-24 bg-gray-900 rounded-2xl" />
        </div>
      </div>
    )
  }

  const header = (title: string, back: () => void, backLabel: string) => (
    <div className="flex items-center gap-3 mb-4">
      <button type="button" onClick={back} aria-label={backLabel}
        className="w-11 h-11 -ml-2 grid place-items-center text-gray-400 hover:text-white rounded-xl hover:bg-gray-900">←</button>
      <h1 className="text-xl font-bold">{title}</h1>
    </div>
  )

  // ---- Builder ----
  if (editing) {
    const d = editing.draft
    const w = Math.min(week, d.weeks)
    const n = Math.min(day, d.days_per_week)
    const later = filledLaterWeeks(d)
    const errors = [...(tried ? draftProblems(d, takenNames(editing.id)) : []), ...(saveError ? [saveError] : [])]
    const otherWeeks = d.weeks === 2 ? 'week 2' : `weeks 2–${d.weeks}`
    const setCount = (field: 'days_per_week' | 'weeks', v: number) => setDraft(x => ({ ...x, [field]: v }))
    return (
      <div className="min-h-screen bg-gray-950 text-white pb-32">
        <PageNav onNavigate={go => { if (okToLeave()) go() }} />
        <div className="max-w-2xl mx-auto px-4 py-4" data-testid="template-builder">
          {header(editing.id ? 'Edit template' : 'New template', closeEditor, 'Back to templates')}
          {editing.from && (
            <p className="text-xs text-teal-200 bg-teal-950/40 border border-teal-900 rounded-xl px-3 py-2 mb-4">
              This is your own copy of the CoachBoard starter “{editing.from}”. Change anything you like, then Save.
              The CoachBoard starter itself stays as it is.
            </p>
          )}

          {/* Step 1: about the template */}
          <section className={`${card} p-4 space-y-5`}>
            <p className="text-sm font-semibold text-white">Step 1 · About this template</p>
            <div>
              <label htmlFor="tpl-name" className={`${sectionTitle} block mb-1.5`}>Name</label>
              <input id="tpl-name" value={d.name} maxLength={80} placeholder="e.g. Fat loss – 3 days"
                onChange={e => setDraft(x => ({ ...x, name: e.target.value }))} className={inputCls} data-testid="tpl-name" />
              <p className="text-[11px] text-gray-500 mt-1">Coaches see this name when they pick a template for a client.</p>
            </div>
            <div>
              <p className={`${sectionTitle} mb-1.5`}>Level</p>
              <div className="flex gap-2">
                {TEMPLATE_LEVELS.map(l => (
                  <button key={l.value} type="button" aria-pressed={d.level === l.value} className={chip(d.level === l.value)}
                    onClick={() => setDraft(x => ({ ...x, level: l.value as TemplateLevel }))}>{l.label}</button>
                ))}
              </div>
            </div>
            <div>
              <p className={`${sectionTitle} mb-1.5`}>Training days a week</p>
              <div className="flex flex-wrap gap-2" data-testid="tpl-days">
                {[1, 2, 3, 4, 5, 6, 7].map(k => (
                  <button key={k} type="button" aria-pressed={d.days_per_week === k} className={chip(d.days_per_week === k)}
                    onClick={() => setCount('days_per_week', k)}>{k}</button>
                ))}
              </div>
              <p className="text-[11px] text-gray-500 mt-1">
                The days are numbered Day 1, Day 2… When the template is given to a client, the coach picks which
                weekdays they train on (e.g. Mon / Wed / Fri).
              </p>
            </div>
            <div>
              <p className={`${sectionTitle} mb-1.5`}>How many weeks</p>
              <div className="flex items-center gap-3">
                <div className="flex items-center rounded-xl border border-gray-700 bg-gray-800 overflow-hidden">
                  <button type="button" aria-label="One week fewer" disabled={d.weeks <= 1} onClick={() => setCount('weeks', d.weeks - 1)}
                    className="w-12 h-11 text-gray-300 disabled:opacity-30">−</button>
                  <span className="w-10 text-center text-sm font-semibold" data-testid="tpl-weeks">{d.weeks}</span>
                  <button type="button" aria-label="One more week" disabled={d.weeks >= MAX_TEMPLATE_WEEKS} onClick={() => setCount('weeks', d.weeks + 1)}
                    className="w-12 h-11 text-gray-300 disabled:opacity-30">+</button>
                </div>
                <span className="text-sm text-gray-400">{d.weeks === 1 ? 'week' : 'weeks'}</span>
              </div>
              <p className="text-[11px] text-gray-500 mt-1">
                1 week = the same week, given once. More weeks let each week be different, e.g. heavier in week 3.
              </p>
            </div>
            <div>
              <label htmlFor="tpl-notes" className={`${sectionTitle} block mb-1.5`}>Note for the client (optional)</label>
              <textarea id="tpl-notes" value={d.notes} maxLength={MAX_TEMPLATE_NOTES} rows={2}
                placeholder="e.g. Drink water between sets. Tell your coach about any pain."
                onChange={e => setDraft(x => ({ ...x, notes: e.target.value }))} className={inputCls} />
              <p className="text-[11px] text-gray-500 mt-1">Shown at the end of each week of the client’s plan.</p>
            </div>
          </section>

          {/* Step 2: the days */}
          <section className={`${card} p-4 mt-4 space-y-4`}>
            <div>
              <p className="text-sm font-semibold text-white">Step 2 · The exercises for each day</p>
              <p className="text-xs text-gray-400 mt-1">
                {d.weeks > 1
                  ? `Pick a week, then a day, and add its exercises. Every day of every week needs at least one exercise.`
                  : `Pick a day and add its exercises. Every day needs at least one exercise.`}
                {' '}The starting weight is copied into the client’s plan; leave it empty for bodyweight.
              </p>
            </div>

            {d.weeks > 1 && (
              <div>
                <p className={`${sectionTitle} mb-1.5`}>Week</p>
                <div className="flex flex-wrap gap-2" role="tablist" aria-label="Weeks">
                  {Array.from({ length: d.weeks }, (_, i) => i + 1).map(k => (
                    <button key={k} type="button" role="tab" aria-selected={w === k} className={chip(w === k)}
                      onClick={() => setWeek(k)}>Week {k}</button>
                  ))}
                </div>
                <button type="button" data-testid="tpl-copy-week1"
                  onClick={() => {
                    if (later.length && !confirm(`Replace week${later.length === 1 ? '' : 's'} ${later.join(', ')} with a copy of week 1?`)) return
                    setDraft(copyWeekOneToAll)
                    showToast(`✓ Week 1 copied to ${otherWeeks}. Now change what should be different.`)
                  }}
                  className="mt-2 text-xs text-orange-300 hover:text-orange-200 underline underline-offset-2">
                  Copy week 1 to {otherWeeks}
                </button>
              </div>
            )}

            <div>
              <p className={`${sectionTitle} mb-1.5`}>Day</p>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2" role="tablist" aria-label="Days">
                {Array.from({ length: d.days_per_week }, (_, i) => i + 1).map(k => {
                  const x = draftDay(d, w, k)
                  const count = x.exercises.filter(e => e.name.trim()).length
                  const on = n === k
                  return (
                    <button key={k} type="button" role="tab" aria-selected={on} onClick={() => setDay(k)} data-testid={`tpl-day-${k}`}
                      className={`min-h-[56px] text-left rounded-xl border px-3 py-2 transition ${on ? 'border-orange-500 bg-orange-500/10' : 'border-gray-700 bg-gray-800/60 hover:border-gray-500'}`}>
                      <span className="block text-sm font-semibold text-white">Day {k}</span>
                      <span className={`block text-[11px] truncate ${count ? 'text-gray-400' : 'text-amber-300'}`}>
                        {count ? `${x.title.trim() || 'No title'} · ${count} ex` : 'Empty'}
                      </span>
                    </button>
                  )
                })}
              </div>
            </div>

            <div className="border-t border-gray-800 pt-4">
              <p className="text-sm font-semibold text-orange-300 mb-3">{d.weeks > 1 ? `Week ${w} · ` : ''}Day {n}</p>
              <TemplateDayEditor key={dayKey(w, n)} value={draftDay(d, w, n)} companyId={companyId}
                label={`${d.weeks > 1 ? `Week ${w} · ` : ''}Day ${n}`}
                onChange={next => setDraft(x => ({ ...x, grid: { ...x.grid, [dayKey(w, n)]: next } }))} />
            </div>
          </section>

          {errors.length > 0 && (
            <div className="mt-4 rounded-xl border border-red-800 bg-red-950/40 px-4 py-3" role="alert" data-testid="tpl-errors">
              <p className="text-sm font-semibold text-red-300">Not saved yet:</p>
              <ul className="list-disc pl-5 mt-1 space-y-0.5">{errors.map(e => <li key={e} className="text-xs text-red-200">{e}</li>)}</ul>
            </div>
          )}
        </div>

        {/* Save bar */}
        <div className="fixed bottom-0 inset-x-0 z-30 bg-gray-950/95 border-t border-gray-800 px-4 pt-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))]">
          <div className="max-w-2xl mx-auto flex gap-2">
            <button type="button" onClick={closeEditor} className="flex-1 min-h-[48px] bg-gray-800 hover:bg-gray-700 text-white text-sm rounded-xl">Cancel</button>
            <button type="button" onClick={save} disabled={saving} data-testid="tpl-save"
              className="flex-[2] min-h-[48px] bg-orange-500 hover:bg-orange-400 disabled:opacity-50 text-white text-sm font-semibold rounded-xl">
              {saving ? 'Saving…' : editing.id ? 'Save changes' : 'Save template'}
            </button>
          </div>
        </div>
        {toast && <Toast {...toast} />}
      </div>
    )
  }

  // ---- View (read-only) ----
  if (viewing) {
    const t = viewing
    const days = daysBy[t.id] || []
    const vw = Math.min(viewWeek, t.weeks)
    return (
      <div className="min-h-screen bg-gray-950 text-white pb-10">
        <PageNav />
        <div className="max-w-2xl mx-auto px-4 py-4" data-testid="template-view">
          {header(t.name, () => setViewing(null), 'Back to templates')}
          <p className="text-xs text-gray-400">{levelLabel(t.level)} · {templateSummary(t, exerciseCount(days, t))}</p>
          {t.notes && <p className="text-xs text-gray-500 mt-1">{t.notes}</p>}
          {!t.company_id && (
            <p className="text-xs text-gray-400 bg-gray-900 border border-gray-800 rounded-xl px-3 py-2 mt-3">
              A CoachBoard starter template: it can’t be changed. {canEdit ? 'To change it, make your own copy below.' : ''}
            </p>
          )}
          {t.weeks > 1 && (
            <div className="flex flex-wrap gap-2 mt-4">
              {Array.from({ length: t.weeks }, (_, i) => i + 1).map(k => (
                <button key={k} type="button" className={chip(vw === k)} onClick={() => setViewWeek(k)}>Week {k}</button>
              ))}
            </div>
          )}
          <ul className="space-y-3 mt-4">
            {days.filter(x => x.week_no === vw && x.day_no <= t.days_per_week).map(x => (
              <li key={`${x.week_no}:${x.day_no}`} className={`${card} p-4`}>
                <p className="text-sm font-semibold text-white">Day {x.day_no}{x.title ? ` · ${x.title}` : ''}</p>
                <ol className="mt-2 space-y-1">
                  {(x.exercises || []).map((e, i) => (
                    <li key={i} className="text-xs text-gray-300">
                      {i + 1}. <span className="text-white">{e.name}</span>
                      <span className="text-gray-400">{e.sets ? ` · ${e.sets} × ${e.reps}` : e.reps ? ` · ${e.reps}` : ''}{e.kg ? ` @ ${e.kg} kg` : ''}{e.rest ? ` · rest ${e.rest}` : ''}</span>
                      {e.note && <span className="block pl-4 text-gray-500">{e.note}</span>}
                    </li>
                  ))}
                </ol>
              </li>
            ))}
          </ul>
          <div className="space-y-2 mt-6">
            {canEdit && (t.company_id
              ? !t.archived && <button type="button" className={primary} onClick={() => openEdit(t)}>Edit this template</button>
              : <button type="button" className={primary} onClick={() => openCopy(t)} data-testid="tpl-copy-starter">Make my own copy to change</button>)}
            <button type="button" className={secondary} onClick={() => setViewing(null)}>Back to templates</button>
          </div>
        </div>
        {toast && <Toast {...toast} />}
      </div>
    )
  }

  // ---- List ----
  const row = (t: PlanTemplate) => {
    const days = daysBy[t.id] || []
    const titles = days.filter(x => x.week_no === 1 && x.day_no <= t.days_per_week).map(x => x.title).filter(Boolean)
    return (
      <li key={t.id} className={`${card} p-4`} data-testid="template-row">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="text-sm font-semibold text-white">{t.name}</p>
            <p className="text-xs text-gray-400 mt-0.5">{levelLabel(t.level)} · {templateSummary(t, exerciseCount(days, t))}</p>
            {titles.length > 0 && <p className="text-[11px] text-gray-500 mt-0.5 truncate">{titles.join(' · ')}</p>}
          </div>
          {t.archived && <span className="text-[10px] uppercase tracking-wider text-gray-400 border border-gray-700 rounded px-1.5 py-0.5 shrink-0">Archived</span>}
        </div>
        <div className="flex flex-wrap gap-2 mt-3">
          <button type="button" onClick={() => { setViewWeek(1); setViewing(t); window.scrollTo({ top: 0 }) }}
            className={`${small} border-gray-700 text-gray-200 hover:border-gray-500`}>View</button>
          {canEdit && t.company_id && !t.archived && <>
            <button type="button" onClick={() => openEdit(t)} data-testid="tpl-edit"
              className={`${small} border-orange-700 text-orange-300 hover:border-orange-500`}>Edit</button>
            <button type="button" onClick={() => setArchived(t, true)} data-testid="tpl-archive"
              className={`${small} border-gray-700 text-gray-400 hover:text-white hover:border-gray-500`}>Archive</button>
          </>}
          {canEdit && t.company_id && t.archived && (
            <button type="button" onClick={() => setArchived(t, false)} data-testid="tpl-restore"
              className={`${small} border-gray-700 text-gray-200 hover:border-gray-500`}>Restore</button>
          )}
          {canEdit && !t.company_id && (
            <button type="button" onClick={() => openCopy(t)}
              className={`${small} border-gray-700 text-gray-200 hover:border-gray-500`}>Make my own copy</button>
          )}
        </div>
      </li>
    )
  }

  return (
    <div className="min-h-screen bg-gray-950 text-white pb-10">
      <PageNav />
      <div className="max-w-2xl mx-auto px-4 py-4" data-testid="page-templates">
        {header('Plan templates', () => router.push('/dashboard'), 'Back')}

        {problem ? <p className="text-sm text-amber-300">{problem}</p> : <>
          {/* How it works: spelled out, every time */}
          <section className={`${card} p-4`} data-testid="templates-how">
            <p className="text-sm font-semibold text-white">How templates work</p>
            <ol className="mt-2 space-y-1.5 text-xs text-gray-300 list-decimal pl-4">
              <li>A template is a ready-made programme: which exercises on Day 1, Day 2…, for 1 or more weeks.</li>
              <li><span className="text-white">Build your gym’s own</span> with + New template, or make your own copy of a CoachBoard starter.</li>
              <li>To give one to a client: open the client → <span className="text-white">Plans</span> → <span className="text-white">+ New plan</span> → <span className="text-white">Start from a template</span>, then pick the start date and training days.</li>
              <li>The days are <span className="text-white">copied</span> into the client’s plan. Changing a template later does not change plans already given; change those on the client’s Plans tab.</li>
              <li>You can also save any client’s plan as a template: on their Plans tab, a plan’s <span className="text-white">⋯ → Save as my gym’s template</span>.</li>
            </ol>
          </section>

          {/* Your gym's templates */}
          <section className="mt-6">
            <div className="flex items-center justify-between gap-3 mb-2">
              <p className={sectionTitle}>Your gym’s templates ({ownActive.length})</p>
            </div>
            {canEdit && (
              <button type="button" className={primary + ' mb-3'} onClick={() => startEdit(null, blankDraft())} data-testid="tpl-new">
                + New template
              </button>
            )}
            {!canEdit && <p className="text-xs text-gray-500 mb-3">Your login can see templates but not change them.</p>}
            {ownActive.length
              ? <ul className="space-y-3">{ownActive.map(row)}</ul>
              : <p className="text-sm text-gray-400 bg-gray-900 border border-dashed border-gray-800 rounded-2xl px-4 py-5 text-center">
                  Your gym has no templates of its own yet.
                </p>}
          </section>

          {/* CoachBoard starters */}
          {starters.length > 0 && (
            <section className="mt-8">
              <p className={sectionTitle}>CoachBoard starter templates ({starters.length})</p>
              <p className="text-xs text-gray-500 mt-1 mb-2">Ready to use for any client. They can’t be changed here: make your own copy to change one.</p>
              <ul className="space-y-3">{starters.map(row)}</ul>
            </section>
          )}

          {/* Archived */}
          {ownArchived.length > 0 && (
            <section className="mt-8">
              <button type="button" onClick={() => setShowArchived(s => !s)} aria-expanded={showArchived}
                className="text-xs text-gray-400 hover:text-white">
                {showArchived ? '▾' : '▸'} Archived ({ownArchived.length}) — not offered for new plans
              </button>
              {showArchived && <ul className="space-y-3 mt-2">{ownArchived.map(row)}</ul>}
            </section>
          )}
        </>}
      </div>
      {toast && <Toast {...toast} />}
    </div>
  )
}

function Toast({ text, kind }: { text: string; kind: 'success' | 'error' }) {
  return (
    <div role="status" aria-live="polite"
      className={`fixed left-1/2 -translate-x-1/2 bottom-24 z-50 max-w-[92vw] px-4 py-2.5 rounded-xl text-sm shadow-xl ${kind === 'success' ? 'bg-green-600 text-white' : 'bg-red-600 text-white'}`}>
      {text}
    </div>
  )
}
