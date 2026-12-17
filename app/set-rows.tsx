'use client'

// Set rows under a ticked exercise (17 Nov; shared since 19 Nov by the coach's plan day on the client page and
// a self-training member's own day in the client app): "Set 1 [−][kg][+] × [reps] ✕", + Set copies the row above,
// ✕ removes one (always at least one). kg is optional (bodyweight); a row without reps isn't saved.
// Set 1's kg / reps flow down to the sets below that had the same value (4 Dec).
// Same as last time and not opened yet (4 Dec): one line "3×10 @ 40 kg · same as last" with ✎ to open the rows.
// Suggested numbers (17 Dec): rows the coach hasn't touched yet (last time's, or the plan's starting weight) are
// grey, so a suggestion never looks like a logged set; they turn white once changed. Save logs what is shown.
import { type ReactNode, useState } from 'react'
import NumBox from '@/app/num-box'
import { type SetEntry, stepWeight, flowDown, setsText } from '@/lib/exercise-logs'

const MAX_SETS = 20

export default function SetRows({ name, rows: given, onChange, last, hint = '', sameAsLast = false, suggested = false }: {
  name: string
  rows: SetEntry[]
  onChange: (rows: SetEntry[]) => void
  last: ReactNode   // "Last: 3×10 @ 12 kg · 12 Nov" or "First time logging this exercise"
  hint?: string     // "Target 20 kg × 10 · 25 kg × 8": the plan's per-set targets when the rows came from the last log
  sameAsLast?: boolean // the rows are last time's, untouched: start as one line (✎ opens them)
  suggested?: boolean  // the rows are pre-filled and untouched: numbers shown grey
}) {
  const [opened, setOpened] = useState(false)
  const rows: SetEntry[] = given.length ? given : [{ kg: null, reps: null }]
  if (sameAsLast && !opened) return (
    <div className="pl-3 sm:pl-11 pr-2 pb-2.5 -mt-1 space-y-1">
      {hint && <p data-testid="target-hint" className="text-[11px] text-orange-300/80">{hint}</p>}
      <div className="flex items-center gap-2">
        <p data-testid="sets-line" className="flex-1 min-w-0 text-sm text-gray-400 truncate">
          {setsText(rows)} <span className="text-[11px] text-gray-500">· same as last</span>
        </p>
        <button type="button" data-testid={`edit-sets-${name}`} aria-label={`Change sets of ${name}`} onClick={() => setOpened(true)}
          className="h-11 px-4 shrink-0 rounded-lg border border-gray-700 text-sm text-orange-300 hover:border-orange-500">✎ Change</button>
      </div>
    </div>
  )
  const box = `min-w-0 h-11 bg-gray-800 ${suggested ? 'text-gray-400' : 'text-white'} text-center rounded-lg px-1 outline-none focus:ring-2 focus:ring-orange-500 border border-gray-700 text-sm`
  // A change to set 1 also goes to the sets below that still had set 1's old value (4 Dec, lib flowDown)
  const change = (j: number, patch: Partial<SetEntry>) => onChange(flowDown(rows, j, patch))
  const step = 'w-9 h-11 shrink-0 rounded-lg border border-gray-700 bg-gray-800 text-gray-200 text-base active:bg-gray-700'
  return (
    <div className="pl-3 sm:pl-11 pr-2 pb-2.5 -mt-1 space-y-1.5" data-testid={`set-rows-${name}`} data-suggested={suggested ? 'yes' : 'no'}>
      <p className="text-[11px] text-gray-500">{last}</p>
      {hint && <p data-testid="target-hint" className="text-[11px] text-orange-300/80">{hint}</p>}
      {rows.map((r, j) => (
        <div key={j} className="flex items-center gap-1.5">
          <span className="w-9 shrink-0 text-[11px] text-gray-500">Set {j + 1}</span>
          {/* − / + kg (4 Dec): 2.5 kg steps from 10 kg, 1 kg below (stepWeight); no keyboard */}
          <button type="button" aria-label={`Lighter: ${name} set ${j + 1}`} disabled={r.kg == null}
            onClick={() => change(j, { kg: stepWeight(r.kg, -1) })} className={`${step} disabled:opacity-30`}>−</button>
          <NumBox kind="weight" label={`${name} set ${j + 1} kg`} placeholder="kg" className={`${box} w-14`}
            value={r.kg} onValue={kg => change(j, { kg })} />
          <button type="button" aria-label={`Heavier: ${name} set ${j + 1}`}
            onClick={() => change(j, { kg: stepWeight(r.kg, 1) })} className={step}>+</button>
          <span className="text-gray-500 text-xs">×</span>
          <NumBox kind="reps" label={`${name} set ${j + 1} reps`} placeholder="reps" className={`${box} w-14`}
            value={r.reps} onValue={reps => change(j, { reps })} />
          <button type="button" aria-label={`Remove set ${j + 1} of ${name}`} disabled={rows.length <= 1}
            onClick={() => onChange(rows.filter((_, k) => k !== j))}
            className="w-8 h-11 shrink-0 rounded-lg text-gray-500 hover:text-white disabled:opacity-30">✕</button>
        </div>
      ))}
      <button type="button" disabled={rows.length >= MAX_SETS}
        onClick={() => onChange([...rows, { ...rows[rows.length - 1] }])}
        className="h-11 px-4 rounded-lg border border-gray-700 text-sm text-orange-300 hover:border-orange-500 disabled:opacity-40">
        + Set
      </button>
    </div>
  )
}
