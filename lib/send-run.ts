// "Send to all": a guided run through a list, one WhatsApp chat at a time (shared 2 Jan 2027, ROADMAP #158; it started
// with today's absentees, 19 Nov). Each tap opens the next chat with the message ready; the person presses Send in
// WhatsApp and comes back. The app can't see whether Send was pressed: say "opened", never "sent".
// Bar: app/send-run.tsx. Checks: scripts/check-send-run.ts, scripts/check-absences.ts. Pure, no Supabase calls.

export const waLink = (digits: string, text: string) => `https://wa.me/${digits}?text=${encodeURIComponent(text)}`

export type RunState = { queue: string[]; index: number; opened: number; skipped: number }

export const startRun = (ids: string[]): RunState => ({ queue: ids, index: 0, opened: 0, skipped: 0 })
// After the current one was opened (sent) or skipped: move on
export const advance = (r: RunState, how: 'opened' | 'skipped'): RunState =>
  ({ ...r, index: r.index + 1, opened: r.opened + (how === 'opened' ? 1 : 0), skipped: r.skipped + (how === 'skipped' ? 1 : 0) })
// Those still to come that no longer belong (paid meanwhile, sent from their own row) drop out, counted as neither
export const withoutGone = (r: RunState, has: (id: string) => boolean): RunState =>
  ({ ...r, queue: r.queue.filter((id, i) => i < r.index || has(id)) })
export const runDone = (r: RunState) => r.index >= r.queue.length
export const runCurrent = (r: RunState): string | null => (runDone(r) ? null : r.queue[r.index])
// "3 of 12" (the one being shown, counting from 1)
export const runProgress = (r: RunState) => `${Math.min(r.index + 1, r.queue.length)} of ${r.queue.length}`
export const runTotals = (r: RunState) => `${r.opened} opened, ${r.skipped} skipped`
export const runSummary = (r: RunState) => `Done: ${runTotals(r)}`   // the absentees page's wording
