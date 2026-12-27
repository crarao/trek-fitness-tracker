// Supabase returns at most 1,000 rows per read, without an error. A read that can grow past that
// (all clients of all gyms, their fee periods, AI usage …) goes through readAllRows, page by page.
// The query must be ordered by something unique (add .order('id') last), or pages can overlap.

export const PAGE_ROWS = 1000

type Res = { data: unknown[] | null; error: { message: string } | null }

// All rows, or an error: never part of the rows as if they were all. A row with an id that comes
// twice (something was added between two pages) is kept once.
export async function readAllRows<T>(page: (from: number, to: number) => PromiseLike<Res>): Promise<{ data: T[]; error: null } | { data: null; error: { message: string } }> {
  const rows: T[] = []
  const seen = new Set<unknown>()
  for (let from = 0; ; from += PAGE_ROWS) {
    const { data, error } = await page(from, from + PAGE_ROWS - 1)
    if (error) return { data: null, error }
    for (const r of data || []) {
      const id = (r as { id?: unknown }).id
      if (id != null) { if (seen.has(id)) continue; seen.add(id) }
      rows.push(r as T)
    }
    if (!data || data.length < PAGE_ROWS) return { data: rows, error: null }
  }
}

export type AuthLogin = { id: string; last_sign_in_at?: string | null }

// Every login's last sign-in. The list is read until a page brings nothing new, because Auth may give
// fewer logins per page than asked for. Staff the list didn't reach are asked for one by one.
// complete = false: some staff couldn't be read, so "never" can't be claimed.
export async function readSignIns(
  list: (page: number) => Promise<{ users: AuthLogin[]; error: unknown }>,
  one: (id: string) => Promise<{ user: AuthLogin | null; error: unknown }>,
  staffIds: string[],
): Promise<{ at: Map<string, string>; complete: boolean }> {
  const at = new Map<string, string>()
  const seen = new Set<string>()
  for (let page = 1; page <= 500; page++) {
    const { users, error } = await list(page)
    if (error) break
    const before = seen.size
    for (const u of users) { seen.add(u.id); if (u.last_sign_in_at) at.set(u.id, u.last_sign_in_at) }
    if (seen.size === before) break
  }
  let complete = true
  const missing = staffIds.filter(id => !seen.has(id))
  for (let i = 0; i < missing.length; i += 20) {
    await Promise.all(missing.slice(i, i + 20).map(async id => {
      const { user, error } = await one(id)
      if (error || !user) complete = false
      else if (user.last_sign_in_at) at.set(id, user.last_sign_in_at)
    }))
  }
  return { at, complete }
}
