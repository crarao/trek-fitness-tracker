'use client'

// Super Admin → Dojos (ROADMAP #122): every dojo's plan, billable students (active + on hold) and meter state, with the
// monthly price after discount and the last snapshot date. Sort by billable or state; grace / over rows are tinted.
// Totals leave out test accounts (is_test). "Take snapshot now" runs the same function as the daily cron.
// Access: proxy.ts lets only super_admin open /admin/*, the API routes check again, and RLS lets only super admin read
// other dojos' rows. Reads only; edits are on /admin/dojos/<company id>.

import { useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import { supabase } from '@/lib/supabase'
import { formatDate } from '@/lib/locale'
import {
  type Plan, type DojoSubscription, type BillableCounts,
  PLAN_COLUMNS, SUBSCRIPTION_COLUMNS, COUNT_COLUMNS,
  meterState, monthlyPaise, formatPaise, STATE_LABEL, STATE_STYLE, STATE_RANK, type MeterState,
} from '@/lib/billing-plans'

type Company = { id: string; name: string; slug: string | null; is_test?: boolean | null; client_limit: number | null; business_type: string | null }

type Row = {
  company: Company
  sub: DojoSubscription | null
  plan: Plan | null
  counts: BillableCounts | null
  state: MeterState | null
  pricePaise: number
  lastSnapshot: string | null
  clientLimitLow: boolean        // the app's client_limit stops adds before the plan + grace is reached
}

type Sort = 'billable' | 'state'

export default function AdminDojosPage() {
  const [rows, setRows] = useState<Row[] | null>(null)
  const [loadError, setLoadError] = useState('')
  const [sort, setSort] = useState<Sort>('state')
  const [snapBusy, setSnapBusy] = useState(false)
  const [snapMsg, setSnapMsg] = useState('')

  const load = async () => {
    const [cRes, sRes, pRes, nRes, snapRes] = await Promise.all([
      supabase.from('companies').select('*').eq('business_type', 'martial_arts').order('name'),
      supabase.from('dojo_subscriptions').select(SUBSCRIPTION_COLUMNS),
      supabase.from('plans').select(PLAN_COLUMNS).order('sort_order'),
      supabase.from('dojo_billable_counts').select(COUNT_COLUMNS),
      supabase.from('student_count_snapshots').select('company_id, snapshot_date').order('snapshot_date', { ascending: false }).limit(5000),
    ])
    const err = cRes.error || sRes.error || pRes.error || nRes.error || snapRes.error
    if (err) {
      setLoadError(/relation|does not exist|schema cache/i.test(err.message)
        ? 'Not set up yet: run supabase/migrations/20261207180000_billable_counts.sql in this project.'
        : `Couldn't load: ${err.message}`)
      setRows([])
      return
    }
    const plans = (pRes.data || []) as Plan[]
    const subs = new Map(((sRes.data || []) as DojoSubscription[]).map(s => [s.company_id, s]))
    const counts = new Map(((nRes.data || []) as BillableCounts[]).map(c => [c.company_id, c]))
    const last = new Map<string, string>()
    for (const r of (snapRes.data || []) as { company_id: string; snapshot_date: string }[]) if (!last.has(r.company_id)) last.set(r.company_id, r.snapshot_date)
    setRows(((cRes.data || []) as Company[]).map(company => {
      const sub = subs.get(company.id) ?? null
      const plan = sub ? plans.find(p => p.id === sub.plan_id) ?? null : null
      const c = counts.get(company.id) ?? null
      const state = plan && sub && c ? meterState(c.billable_count, plan.max_students, sub.grace_students) : null
      return {
        company, sub, plan, counts: c, state,
        pricePaise: monthlyPaise(plan, sub),
        lastSnapshot: last.get(company.id) ?? null,
        clientLimitLow: !!(plan && sub && company.client_limit != null && company.client_limit < plan.max_students + sub.grace_students),
      }
    }))
    setLoadError('')
  }
  useEffect(() => { load() }, [])

  const sorted = useMemo(() => {
    if (!rows) return []
    const b = (r: Row) => r.counts?.billable_count ?? -1
    return [...rows].sort((x, y) => {
      if (sort === 'state') {
        const d = (x.state ? STATE_RANK[x.state] : 9) - (y.state ? STATE_RANK[y.state] : 9)
        if (d) return d
      }
      return b(y) - b(x) || x.company.name.localeCompare(y.company.name)
    })
  }, [rows, sort])

  const totals = useMemo(() => {
    const real = (rows || []).filter(r => !r.company.is_test && r.sub)
    return {
      dojos: real.length,
      billable: real.reduce((n, r) => n + (r.counts?.billable_count || 0), 0),
      mrr: real.reduce((n, r) => n + r.pricePaise, 0),
      testCount: (rows || []).filter(r => r.company.is_test).length,
    }
  }, [rows])

  const takeSnapshot = async () => {
    setSnapBusy(true); setSnapMsg('')
    try {
      const res = await fetch('/api/admin/snapshots', { method: 'POST' })
      const body = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(body.error || `HTTP ${res.status}`)
      setSnapMsg(`✓ Snapshot saved for ${body.dojos ?? 0} dojo${body.dojos === 1 ? '' : 's'} (today, IST)`)
      await load()
    } catch (e) {
      setSnapMsg(`Couldn't take the snapshot: ${(e as Error).message}`)
    } finally { setSnapBusy(false) }
  }

  const th = 'px-3 py-2 text-left text-[11px] font-semibold text-gray-400 uppercase tracking-wider whitespace-nowrap'
  const td = 'px-3 py-2.5 whitespace-nowrap'

  return (
    <div className="min-h-screen bg-gray-950 text-white">
      <div className="bg-gray-900 border-b border-gray-800 px-4 sm:px-6 py-4">
        <div className="max-w-6xl mx-auto flex items-center gap-3 flex-wrap">
          <Link href="/admin" className="text-sm text-gray-400 hover:text-white py-2">← Super Admin</Link>
          <h1 className="text-xl font-bold flex-1">Dojo plans</h1>
          <button type="button" onClick={takeSnapshot} disabled={snapBusy} data-testid="take-snapshot"
            className="min-h-[44px] px-4 rounded-xl bg-orange-500 hover:bg-orange-400 disabled:opacity-50 text-sm font-semibold">
            {snapBusy ? 'Taking…' : 'Take snapshot now'}
          </button>
        </div>
      </div>

      <div className="max-w-6xl mx-auto px-4 sm:px-6 py-5 space-y-4">
        {snapMsg && <p className={`text-sm ${snapMsg.startsWith('✓') ? 'text-green-400' : 'text-red-400'}`} role="status">{snapMsg}</p>}
        {loadError && <p className="text-sm text-amber-300 bg-amber-950/50 border border-amber-800 rounded-xl px-4 py-3">{loadError}</p>}

        {rows === null ? (
          <p className="text-sm text-gray-500" aria-busy="true">Loading…</p>
        ) : !loadError && (
          <>
            {/* Totals (test accounts left out) */}
            <div className="grid grid-cols-3 gap-3" data-testid="page-admin-dojos">
              {[
                ['Dojos', String(totals.dojos)],
                ['Billable students', String(totals.billable)],
                ['MRR', formatPaise(totals.mrr)],
              ].map(([k, v]) => (
                <div key={k} className="bg-gray-900 border border-gray-800 rounded-2xl p-4">
                  <p className="text-[11px] text-gray-500 uppercase tracking-wider">{k}</p>
                  <p className="text-2xl font-bold tabular-nums mt-1">{v}</p>
                </div>
              ))}
            </div>
            {totals.testCount > 0 && <p className="text-xs text-gray-500">Totals leave out {totals.testCount} test account{totals.testCount === 1 ? '' : 's'}.</p>}

            <div className="flex items-center gap-2 text-sm" role="group" aria-label="Sort">
              <span className="text-gray-500">Sort by</span>
              {(['state', 'billable'] as const).map(s => (
                <button key={s} type="button" onClick={() => setSort(s)} aria-pressed={sort === s}
                  className={`px-3 py-1.5 rounded-full border text-xs ${sort === s ? 'bg-orange-500 border-orange-500 text-white' : 'border-gray-700 text-gray-300 hover:border-gray-500'}`}>
                  {s === 'state' ? 'State' : 'Billable'}
                </button>
              ))}
            </div>

            <div className="overflow-x-auto bg-gray-900 border border-gray-800 rounded-2xl">
              <table className="w-full text-sm" data-testid="dojos-table">
                <thead className="border-b border-gray-800">
                  <tr>
                    <th className={th}>Dojo</th><th className={th}>Plan</th>
                    <th className={`${th} text-right`}>Active</th><th className={`${th} text-right`}>On hold</th>
                    <th className={`${th} text-right`}>Billable</th><th className={`${th} text-right`}>Limit (+grace)</th>
                    <th className={th}>State</th><th className={`${th} text-right`}>Monthly</th><th className={th}>Last snapshot</th>
                  </tr>
                </thead>
                <tbody>
                  {sorted.map(r => (
                    <tr key={r.company.id} data-testid="dojo-row" className={`border-b border-gray-800 last:border-0 ${r.state ? STATE_STYLE[r.state].row : ''}`}>
                      <td className={td}>
                        <Link href={`/admin/dojos/${r.company.id}`} className="font-medium text-white hover:text-orange-300 underline-offset-2 hover:underline">{r.company.name}</Link>
                        {r.company.is_test && <span className="ml-2 text-[10px] font-semibold px-1.5 py-0.5 rounded bg-gray-700 text-gray-300">TEST</span>}
                        {r.clientLimitLow && (
                          <p className="text-[11px] text-amber-300 mt-0.5">Client limit {r.company.client_limit} is below the plan + grace</p>
                        )}
                      </td>
                      <td className={td}>{r.plan ? r.plan.name : <span className="text-gray-500">No plan yet</span>}</td>
                      <td className={`${td} text-right tabular-nums`}>{r.counts?.active_count ?? '—'}</td>
                      <td className={`${td} text-right tabular-nums`}>{r.counts?.on_hold_count ?? '—'}</td>
                      <td className={`${td} text-right tabular-nums font-semibold`}>{r.counts?.billable_count ?? '—'}</td>
                      <td className={`${td} text-right tabular-nums text-gray-300`}>{r.plan && r.sub ? `${r.plan.max_students} (+${r.sub.grace_students})` : '—'}</td>
                      <td className={td}>
                        {r.state
                          ? <span className={`text-[11px] font-semibold px-2 py-0.5 rounded-full border ${STATE_STYLE[r.state].badge}`}>{STATE_LABEL[r.state]}</span>
                          : <span className="text-gray-500">—</span>}
                      </td>
                      <td className={`${td} text-right tabular-nums`}>
                        {r.plan ? formatPaise(r.pricePaise) : '—'}
                        {r.sub && r.sub.discount_paise > 0 && <p className="text-[11px] text-gray-500">{formatPaise(r.sub.discount_paise)} off</p>}
                      </td>
                      <td className={`${td} text-gray-400`}>{r.lastSnapshot ? formatDate(r.lastSnapshot, 'IN', 'medium') : 'None yet'}</td>
                    </tr>
                  ))}
                  {sorted.length === 0 && (
                    <tr><td colSpan={9} className="px-3 py-6 text-center text-gray-500">No dojos yet.</td></tr>
                  )}
                </tbody>
                {sorted.length > 0 && (
                  <tfoot className="border-t border-gray-700">
                    <tr className="font-semibold">
                      <td className={td}>Total · {totals.dojos} dojo{totals.dojos === 1 ? '' : 's'}</td>
                      <td className={td} colSpan={3} />
                      <td className={`${td} text-right tabular-nums`}>{totals.billable}</td>
                      <td className={td} colSpan={2} />
                      <td className={`${td} text-right tabular-nums`}>{formatPaise(totals.mrr)}</td>
                      <td className={`${td} text-[11px] font-normal text-gray-500`}>MRR, test accounts left out</td>
                    </tr>
                  </tfoot>
                )}
              </table>
            </div>
            <p className="text-xs text-gray-500">Billable = active + on hold. Archived students are free. Counts are live; snapshots are taken daily at 00:05 IST.</p>
          </>
        )}
      </div>
    </div>
  )
}
