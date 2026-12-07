'use client'

// Super Admin → Dojos → one dojo (ROADMAP #122): live billable count and state, a 90-day trend of the daily snapshots
// (with the plan limit and grace as hairlines), the snapshot table, and the plan / discount / grace / due day editor
// (POST /api/admin/dojo-subscription, super admin only on the server). Saving creates the subscription row if the dojo
// has none. Money in paise; the form takes rupees (rupeesToPaise). Nothing is ever deleted here.

import { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import { useParams } from 'next/navigation'
import { supabase } from '@/lib/supabase'
import { formatDate } from '@/lib/locale'
import {
  type Plan, type DojoSubscription, type BillableCounts, type Snapshot,
  PLAN_COLUMNS, SUBSCRIPTION_COLUMNS, COUNT_COLUMNS, SNAPSHOT_COLUMNS, DEFAULT_GRACE,
  meterState, nextPlan, monthlyPaise, formatPaise, rupeesToPaise, stateMessage, planLine, istToday, daysBefore,
  STATE_LABEL, STATE_STYLE,
} from '@/lib/billing-plans'
import BillableTrend from '@/app/billable-trend'

const TREND_DAYS = 90

type Company = { id: string; name: string; slug: string | null; is_test?: boolean | null; client_limit: number | null }
type Form = { plan_id: string; discount: string; grace: string; due_day: string; notes: string }

const paiseToRupeeText = (p: number) => (p % 100 ? (p / 100).toFixed(2) : String(p / 100))
const input = 'w-full bg-gray-800 text-white rounded-xl px-3 py-2.5 outline-none focus:ring-2 focus:ring-orange-500 border border-gray-700 text-sm'

export default function AdminDojoDetailPage() {
  const { id } = useParams<{ id: string }>()
  const [company, setCompany] = useState<Company | null>(null)
  const [plans, setPlans] = useState<Plan[]>([])
  const [sub, setSub] = useState<DojoSubscription | null>(null)
  const [counts, setCounts] = useState<BillableCounts | null>(null)
  const [snaps, setSnaps] = useState<Snapshot[]>([])
  const [loaded, setLoaded] = useState(false)
  const [loadError, setLoadError] = useState('')
  const [form, setForm] = useState<Form | null>(null)
  const [saving, setSaving] = useState(false)
  const [saveMsg, setSaveMsg] = useState('')

  const fillForm = (s: DojoSubscription | null, ps: Plan[]) => setForm({
    plan_id: s?.plan_id || ps.find(p => p.code === 'small')?.id || ps[0]?.id || '',
    discount: paiseToRupeeText(s?.discount_paise ?? 0),
    grace: String(s?.grace_students ?? DEFAULT_GRACE),
    due_day: String(s?.due_day ?? 10),
    notes: s?.notes || '',
  })

  const load = useCallback(async () => {
    const since = daysBefore(istToday(), TREND_DAYS - 1)
    const [cRes, pRes, sRes, nRes, snapRes] = await Promise.all([
      supabase.from('companies').select('*').eq('id', id).maybeSingle(),
      supabase.from('plans').select(PLAN_COLUMNS).order('sort_order'),
      supabase.from('dojo_subscriptions').select(SUBSCRIPTION_COLUMNS).eq('company_id', id).maybeSingle(),
      supabase.from('dojo_billable_counts').select(COUNT_COLUMNS).eq('company_id', id).maybeSingle(),
      supabase.from('student_count_snapshots').select(SNAPSHOT_COLUMNS).eq('company_id', id).gte('snapshot_date', since).order('snapshot_date'),
    ])
    const err = cRes.error || pRes.error || sRes.error || nRes.error || snapRes.error
    if (err) {
      setLoadError(/relation|does not exist|schema cache/i.test(err.message)
        ? 'Not set up yet: run supabase/migrations/20261207180000_billable_counts.sql in this project.'
        : `Couldn't load: ${err.message}`)
    } else {
      const ps = (pRes.data || []) as Plan[]
      setCompany(cRes.data as Company | null)
      setPlans(ps)
      setSub(sRes.data as DojoSubscription | null)
      setCounts(nRes.data as BillableCounts | null)
      setSnaps((snapRes.data || []) as Snapshot[])
      fillForm(sRes.data as DojoSubscription | null, ps)
      setLoadError('')
    }
    setLoaded(true)
  }, [id])
  useEffect(() => { load() }, [load])

  const save = async () => {
    if (!form || !company) return
    const discount = rupeesToPaise(form.discount)
    const grace = Number(form.grace)
    const dueDay = Number(form.due_day)
    if (discount === null) { setSaveMsg('Discount: rupees, e.g. 250 or 250.50'); return }
    if (!Number.isInteger(grace) || grace < 0) { setSaveMsg('Grace: a whole number, 0 or more'); return }
    if (!Number.isInteger(dueDay) || dueDay < 1 || dueDay > 28) { setSaveMsg('Due day: 1 to 28'); return }
    setSaving(true); setSaveMsg('')
    try {
      const res = await fetch('/api/admin/dojo-subscription', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ company_id: company.id, plan_id: form.plan_id, discount_paise: discount, grace_students: grace, due_day: dueDay, notes: form.notes }),
      })
      const body = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(body.error || `HTTP ${res.status}`)
      setSaveMsg('✓ Saved')
      await load()
    } catch (e) {
      setSaveMsg(`Couldn't save: ${(e as Error).message}`)
    } finally { setSaving(false) }
  }

  const plan = sub ? plans.find(p => p.id === sub.plan_id) ?? null : null
  const state = plan && sub && counts ? meterState(counts.billable_count, plan.max_students, sub.grace_students) : null
  const draftPlan = form ? plans.find(p => p.id === form.plan_id) ?? null : null
  const draftDiscount = form ? rupeesToPaise(form.discount) : null

  return (
    <div className="min-h-screen bg-gray-950 text-white">
      <div className="bg-gray-900 border-b border-gray-800 px-4 sm:px-6 py-4">
        <div className="max-w-4xl mx-auto flex items-center gap-3">
          <Link href="/admin/dojos" className="text-sm text-gray-400 hover:text-white py-2">← Dojo plans</Link>
          <h1 className="text-xl font-bold flex-1 truncate">{company?.name || 'Dojo'}</h1>
          {company?.is_test && <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-gray-700 text-gray-300">TEST</span>}
        </div>
      </div>

      <div className="max-w-4xl mx-auto px-4 sm:px-6 py-5 space-y-4">
        {!loaded && <p className="text-sm text-gray-500" aria-busy="true">Loading…</p>}
        {loadError && <p className="text-sm text-amber-300 bg-amber-950/50 border border-amber-800 rounded-xl px-4 py-3">{loadError}</p>}
        {loaded && !loadError && !company && <p className="text-sm text-gray-400">No such dojo.</p>}

        {loaded && !loadError && company && (
          <div data-testid="page-admin-dojo" className="space-y-4">
            {/* Now */}
            <div className="bg-gray-900 border border-gray-800 rounded-2xl p-4">
              <div className="flex items-baseline justify-between gap-3 flex-wrap">
                <p>
                  <span className="text-4xl font-bold tabular-nums">{counts?.billable_count ?? 0}</span>
                  <span className="text-xl text-gray-400 tabular-nums"> / {plan?.max_students ?? '—'}</span>
                  <span className="text-sm text-gray-400"> billable now</span>
                </p>
                {state && <span className={`text-[11px] font-semibold px-2 py-0.5 rounded-full border ${STATE_STYLE[state].badge}`}>{STATE_LABEL[state]}</span>}
              </div>
              {counts && <p className="text-xs text-gray-400 mt-1">{counts.active_count} active · {counts.on_hold_count} on hold · {counts.archived_count} archived (free)</p>}
              {plan && sub
                ? <p className="text-xs text-gray-300 mt-1">{planLine(plan, sub)}</p>
                : <p className="text-xs text-amber-300 mt-1">No plan set for this dojo yet: pick one below and save.</p>}
              {state && plan && sub && counts && (() => {
                const msg = stateMessage(state, { billable: counts.billable_count, limit: plan.max_students, grace: sub.grace_students, next: nextPlan(plans, plan) })
                return msg ? <p className={`text-sm font-medium mt-2 ${STATE_STYLE[state].text}`}>{msg}</p> : null
              })()}
              {plan && sub && company.client_limit != null && company.client_limit < plan.max_students + sub.grace_students && (
                <p className="text-xs text-amber-300 mt-2">Client limit is {company.client_limit}: the app stops new students there, before the plan + grace ({plan.max_students + sub.grace_students}). Change it in Companies → Edit if needed.</p>
              )}
            </div>

            {/* Trend */}
            <div className="bg-gray-900 border border-gray-800 rounded-2xl p-4">
              <h2 className="text-sm font-semibold mb-3">Billable students, last {TREND_DAYS} days</h2>
              {snaps.length >= 2 && plan && sub ? (
                <BillableTrend label={`Billable students, last ${TREND_DAYS} days`} limit={plan.max_students} grace={sub.grace_students}
                  dateText={iso => formatDate(iso, 'IN', 'dayMonth')}
                  points={snaps.map(s => ({ date: s.snapshot_date, billable: s.billable_count, active: s.active_count, onHold: s.on_hold_count }))} />
              ) : (
                <p className="text-sm text-gray-500">The chart starts once there are two daily snapshots.</p>
              )}
            </div>

            {/* Edit */}
            {form && (
              <div className="bg-gray-900 border border-gray-800 rounded-2xl p-4 space-y-3" data-testid="dojo-plan-form">
                <h2 className="text-sm font-semibold">Plan, discount and grace</h2>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <label className="text-xs text-gray-400 space-y-1">
                    <span>Plan</span>
                    <select value={form.plan_id} onChange={e => setForm({ ...form, plan_id: e.target.value })} className={input}>
                      {plans.filter(p => p.is_active || p.id === sub?.plan_id).map(p => (
                        <option key={p.id} value={p.id}>{p.name} · up to {p.max_students} · {formatPaise(p.price_paise)}/month</option>
                      ))}
                    </select>
                  </label>
                  <label className="text-xs text-gray-400 space-y-1">
                    <span>Discount per month (₹)</span>
                    <input inputMode="decimal" value={form.discount} onChange={e => setForm({ ...form, discount: e.target.value })} className={input} />
                  </label>
                  <label className="text-xs text-gray-400 space-y-1">
                    <span>Grace (students over the limit)</span>
                    <input inputMode="numeric" value={form.grace} onChange={e => setForm({ ...form, grace: e.target.value })} className={input} />
                  </label>
                  <label className="text-xs text-gray-400 space-y-1">
                    <span>Fee due day (1–28)</span>
                    <input inputMode="numeric" value={form.due_day} onChange={e => setForm({ ...form, due_day: e.target.value })} className={input} />
                  </label>
                </div>
                <label className="block text-xs text-gray-400 space-y-1">
                  <span>Notes (only super admin sees them)</span>
                  <textarea value={form.notes} maxLength={500} rows={2} onChange={e => setForm({ ...form, notes: e.target.value })} className={input} />
                </label>
                {draftPlan && draftDiscount !== null && (
                  <p className="text-xs text-gray-400">Monthly price after discount: <span className="text-white font-semibold">{formatPaise(monthlyPaise(draftPlan, { discount_paise: draftDiscount }))}</span></p>
                )}
                <div className="flex items-center gap-3">
                  <button type="button" onClick={save} disabled={saving || !form.plan_id} data-testid="dojo-plan-save"
                    className="min-h-[44px] px-5 rounded-xl bg-orange-500 hover:bg-orange-400 disabled:opacity-50 text-sm font-semibold">
                    {saving ? 'Saving…' : sub ? 'Save changes' : 'Set plan'}
                  </button>
                  {saveMsg && <p className={`text-sm ${saveMsg.startsWith('✓') ? 'text-green-400' : 'text-red-400'}`} role="status">{saveMsg}</p>}
                </div>
              </div>
            )}

            {/* Snapshot table (also the chart's table view) */}
            <div className="bg-gray-900 border border-gray-800 rounded-2xl overflow-hidden">
              <h2 className="text-sm font-semibold px-4 pt-4 pb-2">Daily snapshots</h2>
              {snaps.length === 0 ? (
                <p className="text-sm text-gray-500 px-4 pb-4">None yet. They are taken daily at 00:05 IST, or from Dojo plans → Take snapshot now.</p>
              ) : (
                <div className="overflow-x-auto max-h-96">
                  <table className="w-full text-sm" data-testid="snapshot-table">
                    <thead className="sticky top-0 bg-gray-900 border-b border-gray-800">
                      <tr className="text-[11px] text-gray-400 uppercase tracking-wider">
                        <th className="px-4 py-2 text-left">Date</th><th className="px-3 py-2 text-right">Active</th>
                        <th className="px-3 py-2 text-right">On hold</th><th className="px-3 py-2 text-right">Billable</th>
                        <th className="px-4 py-2 text-right">Archived</th>
                      </tr>
                    </thead>
                    <tbody>
                      {[...snaps].reverse().map(s => (
                        <tr key={s.id} className="border-b border-gray-800 last:border-0 tabular-nums">
                          <td className="px-4 py-2 text-gray-300 whitespace-nowrap">{formatDate(s.snapshot_date, 'IN', 'medium')}</td>
                          <td className="px-3 py-2 text-right">{s.active_count}</td>
                          <td className="px-3 py-2 text-right">{s.on_hold_count}</td>
                          <td className="px-3 py-2 text-right font-semibold">{s.billable_count}</td>
                          <td className="px-4 py-2 text-right text-gray-500">{s.archived_count}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
