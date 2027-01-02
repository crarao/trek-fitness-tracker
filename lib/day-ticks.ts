// "Opened" ticks kept on this phone until the end of the day (2 Jan 2027, ROADMAP #159): after a refresh the dojo home
// still shows whose WhatsApp chat was opened today, and Send to all leaves them out. localStorage only: another phone
// doesn't see them. Student ids only, never names or phone numbers. A new day starts empty (the next tick writes over
// the old list). "Day" = the company's date. Check: scripts/check-day-ticks.ts. Hook: app/use-day-ticks.ts

export const ticksKey = (kind: string, companyId: string) => `coachboard-opened:${kind}:${companyId}`

// What was saved, if it is from that day; anything else (another day, nothing, unreadable) = no ticks
export function readTicks(raw: string | null, day: string): string[] {
  try {
    const v = JSON.parse(raw || 'null')
    return v && v.day === day && Array.isArray(v.ids) ? v.ids.filter((x: unknown): x is string => typeof x === 'string') : []
  } catch { return [] }
}

// The text to save after ticking ids: added to that day's list, or a new list on a new day
export function addTicks(raw: string | null, day: string, ids: string[]): string {
  return JSON.stringify({ day, ids: [...new Set([...readTicks(raw, day), ...ids])] })
}
