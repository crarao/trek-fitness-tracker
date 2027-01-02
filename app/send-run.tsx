'use client'

// The bottom bar of a "Send to all" run (rules in lib/send-run.ts): who is next, "3 of 12", Next, Skip, Stop, and the
// totals at the end. Used by today's absentees (own wording), and with useSendRun by the dojo home (fees, birthdays)
// and the grading exam page. onOpen must open WhatsApp straight from the tap, never after an await: phones block that.

import { useState } from 'react'
import { type RunState, advance, runCurrent, runDone, runProgress, runTotals, startRun, withoutGone } from '@/lib/send-run'

export const SEND_RUN_HELP = 'Opens each chat with the message ready. Press Send in WhatsApp, then come back and tap Next.'

export default function SendRunBar({ run, name, onOpen, onSkip, onClose, openLabel = 'Next', stopLabel = 'Stop', summary = runTotals, help }: {
  run: RunState
  name: string | null            // who is next; null = nobody left
  onOpen: () => void
  onSkip: () => void
  onClose: () => void            // Stop, and Close at the end
  openLabel?: string
  stopLabel?: string
  summary?: (r: RunState) => string
  help?: string
}) {
  return (
    <div className="fixed bottom-0 inset-x-0 z-40 bg-gray-900 border-t border-gray-700 px-4 py-3" data-testid="send-run">
      <div className="max-w-2xl mx-auto">
        {runDone(run) || !name ? (
          <div className="flex items-center gap-3">
            <p className="flex-1 text-sm font-semibold text-green-400">{summary(run)}</p>
            <button type="button" onClick={onClose} className="bg-gray-800 hover:bg-gray-700 text-white text-sm px-4 py-2 rounded-lg">Close</button>
          </div>
        ) : (
          <>
            <div className="flex items-center gap-2">
              <div className="flex-1 min-w-0">
                <p className="text-[11px] text-gray-500">{runProgress(run)}</p>
                <p className="text-sm text-white truncate">Next: <span className="font-semibold">{name}</span></p>
              </div>
              <button type="button" onClick={onSkip} className="text-sm text-gray-300 border border-gray-700 px-3 py-2 rounded-lg">Skip</button>
              <button type="button" onClick={onOpen} className="bg-green-600 hover:bg-green-500 text-white text-sm font-semibold px-4 py-2 rounded-lg">{openLabel}</button>
              <button type="button" onClick={onClose} aria-label="Stop" className="text-gray-500 hover:text-white px-2">{stopLabel}</button>
            </div>
            {help && <p className="text-[11px] text-gray-500 mt-2">{help}</p>}
          </>
        )}
      </div>
    </div>
  )
}

// One run at a time on a page. kind = which list it walks; scope = the filters it was started with: change them and the
// run is gone. has = still belongs to the list now (a family that paid meanwhile is dropped, not opened).
export function useSendRun<K extends string>(scope: string, has: (kind: K, id: string) => boolean) {
  const [cur, setCur] = useState<{ kind: K; scope: string; state: RunState } | null>(null)
  const active = cur && cur.scope === scope ? cur : null
  const run = active ? withoutGone(active.state, id => has(active.kind, id)) : null
  return {
    run,
    kind: active?.kind ?? null,
    current: run ? runCurrent(run) : null,
    start: (kind: K, ids: string[]) => setCur({ kind, scope, state: startRun(ids) }),
    step: (how: 'opened' | 'skipped') => { if (active && run) setCur({ ...active, state: advance(run, how) }) },
    stop: () => setCur(null),
  }
}
