'use client'

// Ticks that last until the end of the day on this phone (rules: lib/day-ticks.ts). In private mode, or when storage
// is full, they last for the visit.

import { useState } from 'react'
import { addTicks, readTicks, ticksKey } from '@/lib/day-ticks'

const load = (key: string) => { try { return localStorage.getItem(key) } catch { return null } }

// companyId / day empty = not known yet: no ticks
export function useDayTicks(kind: string, companyId: string | null, day: string): [Set<string>, (ids: string[]) => void] {
  const key = companyId && day ? ticksKey(kind, companyId) : ''
  const scope = `${key}|${day}`
  const [state, setState] = useState<{ scope: string; ids: Set<string> }>({ scope: '|', ids: new Set() })
  let ids = state.ids
  if (state.scope !== scope) {          // company loaded, or midnight passed: that day's ticks
    ids = new Set(key ? readTicks(load(key), day) : [])
    setState({ scope, ids })
  }
  const add = (more: string[]) => {
    setState(s => ({ scope, ids: new Set([...(s.scope === scope ? s.ids : []), ...more]) }))
    if (key) try { localStorage.setItem(key, addTicks(load(key), day, more)) } catch { /* this visit only */ }
  }
  return [ids, add]
}
