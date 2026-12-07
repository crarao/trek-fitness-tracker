'use client'

// "Students on your plan" (ROADMAP #122): the owner / partner home card. Live count from the dojo_billable_counts view
// (billable = active + on hold; archived are free), the dojo's plan from dojo_subscriptions + plans, a coloured bar by
// meter state (lib/billing-plans.ts) and a 30-day sparkline from student_count_snapshots (hidden under 2 snapshots).
// Read-only, once on load. Shows nothing for other roles, for gyms without a subscription row, or before the SQL
// (supabase/migrations/20261207180000_billable_counts.sql) has run: any read error = hidden.

import { useEffect, useState } from 'react'
import { supabase } from '@/lib/supabase'
import { type Country, formatDate } from '@/lib/locale'
import { memberWord } from '@/lib/labels'
import {
  type Plan, type DojoSubscription, type BillableCounts, type Snapshot,
  PLAN_COLUMNS, SUBSCRIPTION_COLUMNS, COUNT_COLUMNS, SNAPSHOT_COLUMNS,
  meterState, nextPlan, planLine, stateMessage, recentSnapshots, istToday, daysBefore, STATE_STYLE, STATE_LABEL,
} from '@/lib/billing-plans'
import BillableTrend from './billable-trend'

const SHOWN_TO = ['company_admin', 'partner']
const SPARK_DAYS = 30

type Loaded = { plans: Plan[]; sub: DojoSubscription; counts: BillableCounts; snaps: Snapshot[] }

export default function PlanMeterCard({ companyId, role, businessType, country, className = '' }: {
  companyId: string | null
  role: string | null
  businessType: string | null
  country: Country | null
  className?: string
}) {
  const [data, setData] = useState<Loaded | null>(null)
  const allowed = !!role && SHOWN_TO.includes(role)

  useEffect(() => {
    if (!companyId || !allowed) return
    let off = false
    ;(async () => {
      const { data: sub, error } = await supabase.from('dojo_subscriptions').select(SUBSCRIPTION_COLUMNS).eq('company_id', companyId).maybeSingle()
      if (off || error || !sub) return
      const today = istToday()
      const since = daysBefore(today, SPARK_DAYS - 1)
      const [plansRes, countRes, snapRes] = await Promise.all([
        supabase.from('plans').select(PLAN_COLUMNS).order('sort_order'),
        supabase.from('dojo_billable_counts').select(COUNT_COLUMNS).eq('company_id', companyId).maybeSingle(),
        supabase.from('student_count_snapshots').select(SNAPSHOT_COLUMNS).eq('company_id', companyId).gte('snapshot_date', since).order('snapshot_date'),
      ])
      if (off || plansRes.error || countRes.error || !countRes.data) return
      setData({
        plans: (plansRes.data || []) as Plan[],
        sub: sub as DojoSubscription,
        counts: countRes.data as BillableCounts,
        snaps: snapRes.error ? [] : recentSnapshots((snapRes.data || []) as Snapshot[], today, SPARK_DAYS),
      })
    })()
    return () => { off = true }
  }, [companyId, allowed])

  if (!allowed || !data) return null
  const plan = data.plans.find(p => p.id === data.sub.plan_id)
  if (!plan) return null

  const { billable_count: billable, active_count: active, on_hold_count: onHold } = data.counts
  const limit = plan.max_students
  const grace = data.sub.grace_students
  const state = meterState(billable, limit, grace)
  const style = STATE_STYLE[state]
  const many = memberWord(businessType).many.toLowerCase()
  const message = stateMessage(state, { billable, limit, grace, next: nextPlan(data.plans, plan), word: many })
  const scale = Math.max(limit + grace, billable)
  const fill = Math.min(100, (billable / scale) * 100)
  const limitAt = (limit / scale) * 100

  return (
    <div className={className}>
      <div className="bg-gray-900 border border-gray-800 rounded-2xl p-4" data-testid="plan-meter-card">
        <div className="flex items-baseline justify-between gap-3">
          <h2 className="text-sm font-semibold text-white">{memberWord(businessType).many} on your plan</h2>
          <span className={`text-[11px] font-semibold px-2 py-0.5 rounded-full border ${style.badge}`} data-testid="plan-meter-state">{STATE_LABEL[state]}</span>
        </div>

        <p className="mt-2 text-white">
          <span className="text-4xl font-bold tabular-nums" data-testid="plan-meter-billable">{billable}</span>
          <span className="text-xl text-gray-400 tabular-nums"> / {limit}</span>
        </p>

        <div className="relative mt-2 h-2.5 rounded-full bg-gray-800" role="meter" aria-valuemin={0} aria-valuemax={limit + grace} aria-valuenow={billable}
          aria-label={`${billable} of ${limit} ${many} on your plan, plus ${grace} grace`}>
          <div className={`h-full rounded-full ${style.bar}`} style={{ width: `${fill}%` }} />
          {/* Tick at the plan limit; the part after it is the grace */}
          <span aria-hidden className="absolute top-[-3px] bottom-[-3px] w-0.5 bg-gray-400 rounded" style={{ left: `calc(${limitAt}% - 1px)` }} />
        </div>

        <p className="mt-2 text-xs text-gray-400" data-testid="plan-meter-split">
          {active} active · {onHold} on hold · archived {many} are free
        </p>
        <p className="mt-1 text-xs text-gray-300" data-testid="plan-meter-plan">{planLine(plan, data.sub)}</p>
        {message && <p className={`mt-2 text-sm font-medium ${style.text}`} data-testid="plan-meter-message">{message}</p>}

        {data.snaps.length >= 2 && (
          <div className="mt-3">
            <p className="text-[11px] text-gray-500 mb-1">Last {SPARK_DAYS} days</p>
            <BillableTrend compact label={`Billable ${many}, last ${SPARK_DAYS} days`} limit={limit} grace={grace}
              dateText={iso => formatDate(iso, country ?? 'IN', 'dayMonth')}
              points={data.snaps.map(s => ({ date: s.snapshot_date, billable: s.billable_count, active: s.active_count, onHold: s.on_hold_count }))} />
          </div>
        )}
      </div>
    </div>
  )
}
