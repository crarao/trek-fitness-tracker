// Quick taps on one row, each saved on its own (grading exam day: Fee paid, then Pass; #153, 29 Dec).
// The taps show at once; the replies may come back late or out of order. Rules:
//  - Saves of one row go one after the other, so the database ends with the last tap.
//  - A reply only fills in the fields its own save sent, and only when no later tap changed them since.
//  - A failed save puts those fields back to what the database last had, and leaves the other taps alone.
// No Supabase calls here (check: scripts/check-row-saves.ts).

export function rowSaves<T extends { id: string }>() {
  const rows = new Map<string, { tail: Promise<unknown>; waiting: number; saved: T; latest: Map<string, number> }>()
  let count = 0
  // now = the row before this tap; save = sends the fields, answers with the saved row or null when it failed.
  // Resolves to what to put on the row on screen (patch) and whether the save worked.
  return async function run(now: T, fields: Partial<T>, save: () => Promise<T | null>): Promise<{ ok: boolean; patch: Partial<T> }> {
    let r = rows.get(now.id)
    if (!r || !r.waiting) {
      r = { tail: Promise.resolve(), waiting: 0, saved: now, latest: new Map() }
      rows.set(now.id, r)
    }
    const row = r
    const turn = ++count
    const keys = Object.keys(fields) as (keyof T & string)[]
    for (const k of keys) row.latest.set(k, turn)
    row.waiting++
    const mine = row.tail.then(save).catch(() => null)
    row.tail = mine
    const answer = await mine
    row.waiting--
    if (answer) row.saved = answer
    const patch: Partial<T> = {}
    for (const k of keys) if (row.latest.get(k) === turn) patch[k] = row.saved[k]
    return { ok: !!answer, patch }
  }
}
