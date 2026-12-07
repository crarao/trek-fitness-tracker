'use client'

// "Students counted" (ROADMAP #122): the owner / partner home card. The count only: billable = active + on hold
// (archived are free), live from the dojo_billable_counts view, plus a 30-day sparkline from student_count_snapshots
// (hidden under 2 snapshots). Owners never see the plan, limit, price or meter state: plans and prices are agreed per
// dojo by the super admin, and the database doesn't let owners read plans / dojo_subscriptions at all.
// Read-only, once on load. Shows nothing for other roles, for companies that aren't dojos, or before the SQL
// (supabase/migrations/20261207180000_billable_counts.sql) has run: any read error = hidden.

import { useEffect, useState } from 'react'
import { supabase } from '@/lib/supabase'
import { type Country, formatDate } from '@/lib/locale'
import { memberWord } from '@/lib/labels'
import { type BillableCounts, type Snapshot, COUNT_COLUMNS, SNAPSHOT_COLUMNS, recentSnapshots, istToday, daysBefore } from '@/lib/billing-plans'
import BillableTrend from './billable-trend'

const SHOWN_TO = ['company_admin', 'partner']
const SPARK_DAYS = 30

export default function PlanMeterCard({ companyId, role, businessType, country, className = '' }: {
  companyId: string | null
  role: string | null
  businessType: string | null
  country: Country | null
  className?: string
}) {
  const [data, setData] = useState<{ counts: BillableCounts; snaps: Snapshot[] } | null>(null)
  const allowed = !!role && SHOWN_TO.includes(role)

  useEffect(() => {
    if (!companyId || !allowed) return
    let off = false
    ;(async () => {
      const today = istToday()
      const [countRes, snapRes] = await Promise.all([
        supabase.from('dojo_billable_counts').select(COUNT_COLUMNS).eq('company_id', companyId).maybeSingle(),
        supabase.from('student_count_snapshots').select(SNAPSHOT_COLUMNS).eq('company_id', companyId)
          .gte('snapshot_date', daysBefore(today, SPARK_DAYS - 1)).order('snapshot_date'),
      ])
      if (off || countRes.error || !countRes.data) return
      setData({
        counts: countRes.data as BillableCounts,
        snaps: snapRes.error ? [] : recentSnapshots((snapRes.data || []) as Snapshot[], today, SPARK_DAYS),
      })
    })()
    return () => { off = true }
  }, [companyId, allowed])

  if (!allowed || !data) return null
  const { billable_count: billable, active_count: active, on_hold_count: onHold } = data.counts
  const words = memberWord(businessType)
  const many = words.many.toLowerCase()

  return (
    <div className={className}>
      <div className="bg-gray-900 border border-gray-800 rounded-2xl p-4" data-testid="plan-meter-card">
        <h2 className="text-sm font-semibold text-white">{words.many} counted</h2>
        <p className="mt-1 text-white">
          <span className="text-4xl font-bold tabular-nums" data-testid="plan-meter-billable">{billable}</span>
          <span className="text-sm text-gray-400"> {billable === 1 ? words.one.toLowerCase() : many}</span>
        </p>
        <p className="mt-1 text-xs text-gray-400" data-testid="plan-meter-split">
          {active} active · {onHold} on hold · archived {many} are free
        </p>
        {data.snaps.length >= 2 && (
          <div className="mt-3">
            <p className="text-[11px] text-gray-500 mb-1">Last {SPARK_DAYS} days</p>
            <BillableTrend compact label={`${words.many} counted, last ${SPARK_DAYS} days`}
              dateText={iso => formatDate(iso, country ?? 'IN', 'dayMonth')}
              points={data.snaps.map(s => ({ date: s.snapshot_date, billable: s.billable_count, active: s.active_count, onHold: s.on_hold_count }))} />
          </div>
        )}
      </div>
    </div>
  )
}
