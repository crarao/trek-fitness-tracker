'use client'

// One day of a plan template (19 Dec, the Templates page app/company/templates/page.tsx): the day's title and
// its exercises, each with sets, reps, a starting weight (kg) and rest. Same rows as the plan builder
// (app/plan-editor.tsx: Sets · Reps, then Weight · Rest), but for "Day 1, Day 2…" instead of weekdays, and the
// weight is a number (TemplateExercise.kg), which Apply copies into the client's plan as "8 kg".

import { useLayoutEffect, useRef, useState } from 'react'
import { MAX_EXERCISES_PER_DAY, emptyExercise } from '@/lib/plan-structure'
import type { DraftDay, TemplateExercise } from '@/lib/plan-templates'
import NumBox from '@/app/num-box'
import ExercisePicker, { type PickedExercise } from '@/app/exercise-picker'

const inputCls = 'w-full min-w-0 bg-gray-800 text-white rounded-lg px-3 py-2 outline-none focus:ring-2 focus:ring-orange-500 border border-gray-700 text-sm placeholder:text-gray-500'
const smallInput = 'w-full min-w-0 bg-gray-800 text-white rounded-lg px-2 py-1.5 outline-none focus:ring-2 focus:ring-orange-500 border border-gray-700 text-xs placeholder:text-gray-500'
const iconBtn = 'w-9 h-9 grid place-items-center text-xs text-gray-400 border border-gray-700 rounded-lg disabled:opacity-30'
const stepBtn = 'w-9 h-[30px] shrink-0 text-gray-300 active:bg-gray-700'

function defaultsFor(group: string | null | undefined): Pick<TemplateExercise, 'sets' | 'reps'> {
  if (group === 'cardio') return { sets: '', reps: '10 min' }
  if (group === 'mobility') return { sets: '2', reps: '30 s' }
  if (group === 'core') return { sets: '3', reps: '15' }
  return { sets: '3', reps: '10' }
}

export default function TemplateDayEditor({
  value, onChange, label, companyId,
}: {
  value: DraftDay
  onChange: (day: DraftDay) => void
  label: string            // "Week 2 · Day 1", the picker's title
  companyId: string | null // custom exercises are saved to this gym's list
}) {
  const [pickerOpen, setPickerOpen] = useState(false)
  const [renaming, setRenaming] = useState<number | null>(null)
  const [notesOpen, setNotesOpen] = useState<Record<number, boolean>>({})
  const [message, setMessage] = useState('')
  // The picker adds several in a row: always add to the latest day, not the one from when it opened
  const latest = useRef(value)
  useLayoutEffect(() => { latest.current = value })

  const setExercises = (list: TemplateExercise[]) => onChange({ ...latest.current, exercises: list })
  const update = (i: number, patch: Partial<TemplateExercise>) =>
    setExercises(latest.current.exercises.map((e, j) => (j === i ? { ...e, ...patch } : e)))
  const move = (i: number, by: -1 | 1) => {
    const list = [...latest.current.exercises]
    const j = i + by
    if (j < 0 || j >= list.length) return
    ;[list[i], list[j]] = [list[j], list[i]]
    setExercises(list)
  }
  const remove = (i: number) => setExercises(latest.current.exercises.filter((_, j) => j !== i))
  const step = (i: number, field: 'sets' | 'reps', by: 1 | -1) => {
    const e = latest.current.exercises[i]
    const n = parseInt(e[field] || '0', 10)
    if (!/^\d*$/.test(e[field] || '') || Number.isNaN(n)) return
    const next = field === 'sets' ? Math.max(0, Math.min(20, n + by)) : Math.max(1, Math.min(200, n + by))
    update(i, { [field]: next ? String(next) : '' })
  }

  const addPicked = (p: PickedExercise) => {
    const list = latest.current.exercises
    if (list.length >= MAX_EXERCISES_PER_DAY) { setMessage(`Up to ${MAX_EXERCISES_PER_DAY} exercises a day`); return }
    const ex: TemplateExercise = { ...emptyExercise(), name: p.name, ...defaultsFor(p.muscle_group) }
    if (p.exercise_id) ex.exercise_id = p.exercise_id
    const next = { ...latest.current, exercises: [...list, ex] }
    latest.current = next
    onChange(next)
  }

  return (
    <div className="space-y-3" data-testid="template-day-editor">
      <div>
        <label className="text-[11px] text-gray-500 uppercase tracking-wider block mb-1" htmlFor="template-day-title">
          Day title <span className="normal-case tracking-normal text-gray-600">(what the client sees, e.g. Legs, Push, Full body A)</span>
        </label>
        <input id="template-day-title" size={1} value={value.title} maxLength={60} placeholder="e.g. Full body A"
          onChange={e => onChange({ ...latest.current, title: e.target.value })} className={inputCls} />
      </div>

      {!value.exercises.length && (
        <p className="text-xs text-amber-300/90 bg-amber-950/30 border border-amber-900 rounded-lg px-3 py-2">
          No exercises on this day yet. Tap <span className="text-white">+ Add exercise</span> below.
        </p>
      )}

      {value.exercises.map((e, i) => {
        const showNote = !!e.note || !!notesOpen[i]
        return (
          <div key={i} className="rounded-lg border border-gray-800 bg-gray-900 p-2.5 space-y-2" data-testid="template-exercise">
            <div className="flex items-center gap-2">
              <span className="text-[11px] text-gray-500 w-4 text-right shrink-0">{i + 1}</span>
              <button type="button" onClick={() => setRenaming(i)}
                aria-label={`Exercise ${i + 1}: ${e.name || 'pick an exercise'}. Tap to change`}
                className={inputCls + ' font-medium text-left truncate min-h-[44px] ' + (e.name ? '' : 'text-gray-500')}>
                {e.name || 'Tap to pick an exercise'}
              </button>
              <button type="button" onClick={() => remove(i)} aria-label={`Remove exercise ${i + 1}`}
                className={iconBtn + ' hover:text-red-400 hover:border-red-500 shrink-0'}>✕</button>
            </div>
            <div className="grid grid-cols-2 gap-x-2 gap-y-2 pl-6 items-end">
              {(['sets', 'reps'] as const).map(field => (
                <div key={field} className="min-w-0">
                  <span className="block text-[10px] text-gray-500 mb-0.5">{field === 'sets' ? 'Sets' : 'Reps (or time, e.g. 30 s)'}</span>
                  {/^\d*$/.test(e[field] || '') && (field === 'sets' || e.reps) ? (
                    <div className="flex items-center rounded-lg border border-gray-700 bg-gray-800 overflow-hidden">
                      <button type="button" aria-label={field === 'sets' ? 'One set fewer' : 'Fewer reps'} onClick={() => step(i, field, -1)} className={stepBtn}>−</button>
                      <input size={1} aria-label={field === 'sets' ? 'Sets' : 'Reps'} value={e[field]} maxLength={field === 'sets' ? 20 : 40}
                        onChange={ev => update(i, { [field]: ev.target.value })}
                        className="w-full min-w-0 bg-transparent text-center text-xs text-white outline-none" />
                      <button type="button" aria-label={field === 'sets' ? 'One more set' : 'More reps'} onClick={() => step(i, field, 1)} className={stepBtn}>+</button>
                    </div>
                  ) : (
                    <input size={1} aria-label={field === 'sets' ? 'Sets' : 'Reps or time'} value={e[field]} maxLength={40}
                      placeholder={field === 'sets' ? '3' : '10'}
                      onChange={ev => update(i, { [field]: ev.target.value })} className={smallInput} />
                  )}
                </div>
              ))}
              <label className="block min-w-0">
                <span className="block text-[10px] text-gray-500 mb-0.5">Starting weight (kg)</span>
                <NumBox kind="weight" label={`${e.name || 'Exercise'} starting weight in kg`} placeholder="none = bodyweight"
                  className={smallInput + ' text-center'} value={e.kg ?? null}
                  onValue={n => update(i, { kg: n == null ? undefined : n })} />
              </label>
              <label className="block min-w-0">
                <span className="block text-[10px] text-gray-500 mb-0.5">Rest</span>
                <input size={1} value={e.rest} maxLength={30} placeholder="60 s" aria-label="Rest between sets"
                  onChange={ev => update(i, { rest: ev.target.value })} className={smallInput} />
              </label>
            </div>
            {showNote && (
              <div className="pl-6">
                <input size={1} aria-label="Note" value={e.note} maxLength={160} placeholder="Note, e.g. keep back flat"
                  autoFocus={!e.note} onChange={ev => update(i, { note: ev.target.value })} className={smallInput} />
              </div>
            )}
            <div className="flex items-center justify-between gap-2 pl-6">
              {showNote ? <span /> : (
                <button type="button" onClick={() => setNotesOpen(o => ({ ...o, [i]: true }))}
                  className="text-[11px] text-gray-400 hover:text-white whitespace-nowrap">+ Note</button>
              )}
              <div className="flex gap-1 shrink-0">
                <button type="button" onClick={() => move(i, -1)} disabled={i === 0} aria-label="Move up" className={iconBtn}>↑</button>
                <button type="button" onClick={() => move(i, 1)} disabled={i === value.exercises.length - 1} aria-label="Move down" className={iconBtn}>↓</button>
              </div>
            </div>
          </div>
        )
      })}

      <button type="button" onClick={() => setPickerOpen(true)} data-testid="template-add-exercise"
        className="w-full text-sm font-medium text-orange-300 hover:text-orange-200 border border-dashed border-orange-800 hover:border-orange-500 py-3 rounded-lg">
        + Add exercise
      </button>
      {message && <p aria-live="polite" className="text-xs text-amber-300">{message}</p>}

      <ExercisePicker open={pickerOpen} onClose={() => setPickerOpen(false)} onPick={addPicked}
        companyId={companyId} title={label} />
      <ExercisePicker open={renaming !== null} single onClose={() => setRenaming(null)}
        initialQuery={renaming !== null ? value.exercises[renaming]?.name || '' : ''}
        onPick={p => { if (renaming !== null) update(renaming, { name: p.name, exercise_id: p.exercise_id }) }}
        companyId={companyId} title={`${label} · exercise ${renaming !== null ? renaming + 1 : ''}`} />
    </div>
  )
}
