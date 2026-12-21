'use client'

// "Staff today" on the owner / partner home (staff attendance, 20 Dec, ROADMAP #137): N checked in · N late ·
// N absent so far · N on leave · N away from place → the Staff attendance board. Reads its own data (today only); shows nothing when
// the gym's Staff attendance switch is off, the tables aren't there yet, or the login can't manage staff.

import { useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import { supabase } from '@/lib/supabase'
import { normalizeCountry } from '@/lib/locale'
import { localNow, shiftsOn, dayStatus, staffAttendanceOn, awayDay } from '@/lib/staff-attendance'
import { loadStaffData, staffForDay } from '@/lib/staff-attendance-load'

export default function StaffTodayCard({ companyId, show }: { companyId: string | null; show: boolean }) {
  const router = useRouter()
  const [counts, setCounts] = useState<{ in: number; late: number; absent: number; leave: number; away: number; total: number } | null>(null)

  useEffect(() => {
    if (!companyId || !show) return
    let cancelled = false
    ;(async () => {
      const { data: co } = await supabase.from('companies').select('*').eq('id', companyId).maybeSingle()
      if (!staffAttendanceOn(co as { staff_attendance_enabled?: boolean | null } | null)) return
      const now = localNow(normalizeCountry((co as { country?: string | null }).country))
      const d = await loadStaffData(companyId, now.date, now.date)
      if (!d || cancelled) return
      const c = { in: 0, late: 0, absent: 0, leave: 0, away: 0, total: 0 }
      for (const p of staffForDay(d, d.rows)) {
        const mine = d.rows.filter(r => r.profile_id === p.id)
        const states = dayStatus(shiftsOn(d.shifts, p.id, now.date), mine, now, now.date).map(l => l.state)
        const present = states.some(s => s === 'present' || s === 'late' || s === 'half_day')
        c.total++
        if (present) c.in++
        if (states.includes('late')) c.late++
        if (!present && states.includes('absent')) c.absent++
        if (states.some(s => s === 'leave_paid' || s === 'leave_unpaid')) c.leave++
        if (awayDay(mine)) c.away++
      }
      setCounts(c)
    })()
    return () => { cancelled = true }
  }, [companyId, show])

  if (!show || !counts) return null
  return (
    <button type="button" data-nav data-testid="staff-today-card" onClick={() => router.push('/company/staff')}
      className="mx-4 sm:mx-8 mt-3 w-[calc(100%-2rem)] sm:w-[calc(100%-4rem)] text-left bg-gray-900 border border-gray-800 hover:border-gray-600 rounded-xl px-4 py-2.5 text-sm transition">
      <span className="text-gray-400">Staff today: </span>
      <span className="text-green-400">{counts.in} checked in</span>
      {counts.late > 0 && <span className="text-amber-300"> · {counts.late} late</span>}
      {counts.absent > 0 && <span className="text-red-400"> · {counts.absent} absent so far</span>}
      {counts.leave > 0 && <span className="text-sky-300"> · {counts.leave} on leave</span>}
      {counts.away > 0 && <span data-testid="staff-today-away" className="text-amber-300"> · ⚠️ {counts.away} away from place</span>}
      <span className="text-white font-medium"> →</span>
    </button>
  )
}
