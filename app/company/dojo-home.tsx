'use client'

// Dojo owner / partner home (ROADMAP: Dojo owner home redesign, 14 Nov 2026). Rendered by app/company/page.tsx only in
// attendanceMode (a dojo with branches, batches and attendance); gyms, solo coaches and a dojo before branches keep the
// old dashboard. Built around what a dojo owner opens it for: did today's classes happen, which parents to chase for
// fees, who needs attention, and finding a student.
// Everything comes from page.tsx as props (its state and handlers, never copied). The existing sections (Senseis,
// revenue, CoachBoard plan, Settings, the student table) arrive ready-made as slots and are shown unchanged.
// Own reads (read-only, once on load): staff names for "by <who>", 60 days of present attendance (not seen), the next
// grading exam and its picked count. Rules: lib/dojo-home.ts (check: scripts/check-dojo-home.ts).

import { StaffAvatar } from '@/app/staff-photo'
import { type ReactNode, useEffect, useMemo, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { supabase } from '@/lib/supabase'
import { type Country, formatDate, localDateIso } from '@/lib/locale'
import { formatMoney, formatMoneyByCurrency } from '@/lib/currency'
import { memberWord, staffWord } from '@/lib/labels'
import { type Branch, type Batch, timeLabel } from '@/lib/batches'
import { type AttendanceRow } from '@/lib/attendance'
import { type Holiday, HOLIDAY_COLUMNS, holidayFor } from '@/lib/holidays'
import { type LeadSummary } from '@/lib/leads'
import { type GradingExam, type BeltRank } from '@/lib/belts'
import { EXAM_NO_FEES } from '@/lib/grading-load'
import { type PassedResult, PASSED_RESULT_SELECT, passedResults, pendingResults } from '@/lib/certificates'
import {
  type FeeStudent, type FeeRow, type BatchState, type StaffName,
  batchState, todaySummary, todaySummaryText, markedByName, feesToCollect, feeSplitText, notSeen, lastPresentDates,
  firstNamesLine, telHref, ATTENDANCE_LOOKBACK_DAYS, NOT_SEEN_DAYS,
  type BalanceRow,
} from '@/lib/dojo-home'
import { type MemberHold, expectedBackText } from '@/lib/holds'
import BalanceList from '@/app/balance-list'
import BirthdaysCard from '@/app/birthdays-card'
import { birthdayUrl, birthdaysOn } from '@/lib/birthdays'
import { useDayTicks } from '@/app/use-day-ticks'
import { localNow } from '@/lib/staff-attendance'
import SendRunBar, { SEND_RUN_HELP, useSendRun } from '@/app/send-run'

export type DojoStudent = FeeStudent & {
  created_at: string
  batch_id?: string | null
  date_of_birth?: string | null      // Birthdays card (lib/birthdays.ts)
  current_rank_id?: string | null
}

type ManageKey = 'senseis' | 'managers' | 'revenue' | 'plan' | 'settings'

// What the person logged in may use (owner: everything; a manager by their switches, lib/staff-permissions.ts)
// fees: companies.fees_enabled (lib/features.ts); off = no Fees to collect card. Missing = on.
export type DojoCan = { money: boolean; fees?: boolean; members: boolean; leads: boolean; training: boolean }
const ALL_CAN: DojoCan = { money: true, members: true, leads: true, training: true }

type Props<S extends DojoStudent> = {
  companyId: string | null
  companyName: string
  logoUrl: string
  roleLabel: string                  // "Owner" / "Master" / "Partner" ('' until known)
  subLine?: string                   // the line under the name, from page.tsx staffSubline (drops a repeated company name for a solo master)
  soloCompany?: boolean              // individual coach / master: the owner's own name is left off "by …" lines
  ownerName?: string                 // full name ("Grand Master"): shown big, "DSSKA · Owner" below; '' = the dojo name big
  photoUrl?: string | null           // own photo (Settings → Your photo): shown instead of the dojo logo in the header
  settingsHint: string               // what Settings holds: "Your photo, receipts, change password"
  businessType: string | null
  country: Country | null
  currency: string | null
  loading: boolean                   // the student list hasn't loaded yet
  students: S[]                      // active students (all branches; inBranch filters)
  inBranch: (s: S) => boolean        // the page's branch rule (the same one the table uses)
  branches: Branch[]
  batches: Batch[]
  branchFilter: string               // 'all' | branch id | 'none'
  onBranchChange: (id: string) => void
  todaysBatches: Batch[]             // batches meeting today (all branches), start-time order
  attToday: AttendanceRow[]          // today's present rows
  beltsOn: boolean
  beltRanks?: BeltRank[]             // the gym's belts (certificates nudge: belt passed)
  can?: DojoCan                      // missing = everything (the owner)
  leadSummary: LeadSummary | null
  formsWaiting?: number              // parents' forms to check (#146); 0 = nothing shown
  monthByCurrency: { currency: string; amount: number }[] | null   // money received this month; null = couldn't be read
  reminderUrl: (s: S, family?: S[]) => string | null   // family = all children in the row; exactly the link the row's Remind / Send reminder opens (null = opens the student)
  onRefreshFees: () => Promise<{ students: S[]; onHold: Set<string> } | null>   // reads students, fees and holds again (fee run); null = couldn't
  holdMap?: Record<string, MemberHold> | null       // open holds by student (lib/holds.ts); null = table not there yet
  allHolds?: Record<string, MemberHold[]> | null    // every hold by student (Not seen skips days on hold)
  onAddStudent: () => void
  // Fees card → Paid: page.tsx opens the shared Paid sheet (app/paid-sheet.tsx) for the row's students, or for one balance
  paidByPeriod?: Map<string, number> | null   // received per fee period; null = not loaded / no money: no balances shown
  onMarkPaid: (students: S[]) => void
  onCollectBalance: (row: BalanceRow<S>) => void
  onOpenClient: (id: string) => void
  onShowTab: (tab: 'expiring' | 'expired' | 'on_hold') => void
  onLogout: () => void
  banners: ReactNode                 // Subscription banners, unchanged
  studentList: ReactNode             // the member table, unchanged (testids inside)
  manage: {
    senseis: ReactNode | null        // the Coaches section (coaches-section); null = not shown for this gym
    onOpenSenseis: () => void
    managers?: ReactNode | null      // the owner's Managers section (8 Dec, #125); null = not the owner
    managersLabel?: string           // the gym's word for them, plural ("Managers")
    staffAttendance?: boolean        // Staff attendance on and this login manages staff (20 Dec, /company/staff)
    revenue: ReactNode | null        // This month card + revenue drill-in + Plan breakdown; null = no money for this login
    onOpenRevenue: () => void
    plan: ReactNode | null           // CoachBoard subscription status card
    settings: ReactNode              // the Settings panel (shown while settingsOpen)
    settingsOpen: boolean
    onToggleSettings: (open: boolean) => void
  }
}

const initials = (name: string) => name.trim().split(/\s+/).map(n => n[0] || '').join('').toUpperCase().slice(0, 2)

const card = 'bg-gray-900 border border-gray-800 rounded-2xl p-4'
const linkBtn = 'text-xs text-orange-400 hover:text-orange-300 py-2'

export default function DojoHome<S extends DojoStudent>(p: Props<S>) {
  const router = useRouter()
  const can = p.can ?? ALL_CAN
  const mw = memberWord(p.businessType)
  const sw = staffWord(p.businessType)
  const many = mw.many.toLowerCase()
  const one = mw.one.toLowerCase()

  // Batch states follow the clock: refresh each minute while the page is open (no new queries)
  const [now, setNow] = useState(() => new Date())
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 60_000)
    return () => clearInterval(t)
  }, [])
  const todayIso = localDateIso()

  // ---- Reads (read-only) ----
  // Who marked today's rows: owner, partner or sensei names
  const [staffById, setStaffById] = useState<Record<string, StaffName>>({})
  const markerIds = useMemo(() => [...new Set(p.attToday.map(r => r.marked_by).filter((x): x is string => !!x))].sort().join(','), [p.attToday])
  useEffect(() => {
    if (!markerIds) return
    let off = false
    supabase.from('profiles').select('id, full_name, role').in('id', markerIds.split(','))
      .then(({ data, error }) => {
        if (off || error) return
        setStaffById(Object.fromEntries((data || []).map(r => [r.id as string, { full_name: r.full_name as string | null, role: r.role as string | null }])))
      })
    return () => { off = true }
  }, [markerIds])

  // Today's holidays (lib/holidays.ts): a closed batch reads "Holiday", never "Not taken". An error = no table yet = none
  const [holidaysToday, setHolidaysToday] = useState<Holiday[]>([])
  useEffect(() => {
    if (!p.companyId) return
    let off = false
    supabase.from('holidays').select(HOLIDAY_COLUMNS).eq('company_id', p.companyId).eq('holiday_date', localDateIso()).is('removed_at', null)
      .then(({ data, error }) => { if (!off && !error) setHolidaysToday((data || []) as Holiday[]) })
    return () => { off = true }
  }, [p.companyId])

  // Present attendance of the last 60 days, reduced to the last date per student (not seen). Paged: 1,000 rows a page
  const [presence, setPresence] = useState<{ last: Record<string, string>; since: string | null } | null>(null)
  useEffect(() => {
    if (!p.companyId) return
    let off = false
    ;(async () => {
      const rows: { profile_id: string; class_date: string }[] = []
      const PAGE = 1000
      for (let from = 0; from < 20 * PAGE; from += PAGE) {
        const { data, error } = await supabase.from('attendance').select('profile_id, class_date')
          .eq('company_id', p.companyId as string).eq('present', true).gte('class_date', localDateIso(-ATTENDANCE_LOOKBACK_DAYS))
          .order('class_date', { ascending: false }).order('id').range(from, from + PAGE - 1)
        if (error) { if (!off) setPresence({ last: {}, since: null }); return }
        rows.push(...((data || []) as { profile_id: string; class_date: string }[]))
        if ((data || []).length < PAGE) break
      }
      if (!off) setPresence(lastPresentDates(rows))
    })()
    return () => { off = true }
  }, [p.companyId])

  // Next grading exam (scheduled, today or later) and how many students are picked (not removed). No fee is read:
  // the card doesn't show one, and a manager without money must not get it
  const [grading, setGrading] = useState<{ exam: GradingExam | null } | null>(null)
  const activeIds = useMemo(() => new Set(p.students.map(s => s.id)), [p.students])
  const [candidates, setCandidates] = useState<{ student_id: string; removed_at?: string | null }[]>([])
  useEffect(() => {
    if (!p.companyId || !p.beltsOn) return
    let off = false
    ;(async () => {
      const { data, error } = await supabase.from('grading_exams').select(EXAM_NO_FEES)
        .eq('company_id', p.companyId as string).eq('status', 'scheduled').gte('exam_date', localDateIso())
        .order('exam_date').limit(1)
      if (off) return
      if (error) { setGrading({ exam: null }); return }
      const exam = ((data || []) as unknown as GradingExam[])[0] || null
      if (!exam) { setGrading({ exam: null }); return }
      const c = await supabase.from('grading_exam_candidates').select('student_id, removed_at').eq('exam_id', exam.id)
      if (off) return
      setCandidates(c.error ? [] : (c.data || []) as { student_id: string; removed_at?: string | null }[])
      setGrading({ exam })
    })()
    return () => { off = true }
  }, [p.companyId, p.beltsOn])
  // Certificates nudge (lib/certificates.ts): passed grading results (completed exams) with no certificate linked.
  // null = the certificates table isn't there yet (row hidden). Paged: 1,000 rows a page
  const [certPending, setCertPending] = useState<PassedResult[] | null>(null)
  useEffect(() => {
    if (!p.companyId || !p.beltsOn) return
    let off = false
    ;(async () => {
      const certs = await supabase.from('student_certificates').select('grading_result_id')
        .eq('company_id', p.companyId as string).not('grading_result_id', 'is', null)
      if (off || certs.error) return
      const rows: Parameters<typeof passedResults>[0] = []
      for (let page = 0; page < 20; page++) {
        const { data, error } = await supabase.from('grading_exam_candidates').select(PASSED_RESULT_SELECT)
          .eq('company_id', p.companyId as string).eq('result', 'pass').is('removed_at', null)
          .order('id').range(page * 1000, page * 1000 + 999)
        if (off) return
        if (error) { console.error('Passed results error:', error); return }
        rows.push(...((data || []) as unknown as Parameters<typeof passedResults>[0]))
        if ((data || []).length < 1000) break
      }
      setCertPending(pendingResults(passedResults(rows), (certs.data || []) as { grading_result_id: string | null }[]))
    })()
    return () => { off = true }
  }, [p.companyId, p.beltsOn])
  const [showCertPending, setShowCertPending] = useState(false)
  // Picked = ticked (not removed) and still an active student, as on the exam page
  const pickedCount = candidates.filter(c => !c.removed_at && activeIds.has(c.student_id)).length

  // ---- Branch filter (the header's switcher filters every card) ----
  const activeBranches = p.branches.filter(b => !b.is_archived)
  const showSwitcher = activeBranches.length >= 2
  const noBranchCount = p.students.filter(s => !s.branch_id).length
  const students = p.students.filter(p.inBranch)
  const branchName = (id: string | null | undefined) => p.branches.find(b => b.id === id)?.name || ''
  const batchName = (id: string | null | undefined) => p.batches.find(b => b.id === id)?.name || ''
  const batchesShown = p.branchFilter === 'all' || p.branchFilter === 'none'
    ? p.todaysBatches
    : p.todaysBatches.filter(b => b.branch_id === p.branchFilter)

  // ---- 1. Today ----
  const batchRows = batchesShown.map(b => ({
    b, state: batchState(b, p.attToday, now, p.country, holidayFor(holidaysToday, b.branch_id, localDateIso())?.name) as BatchState,
    by: markedByName(p.attToday.filter(r => r.batch_id === b.id), staffById, sw.one, !!p.soloCompany),
  }))
  const summary = todaySummaryText(todaySummary(batchRows.map(r => r.state)))

  // ---- 2. Fees ----
  const onHoldIds = new Set(Object.keys(p.holdMap || {}))
  const fees = feesToCollect({ students, baseCurrency: p.currency, country: p.country, onHold: onHoldIds, paid: can.money ? p.paidByPeriod : null })

  // "Send to all" on Due this week (#158, lib/send-run.ts): one chat per family, every family due in the branch shown,
  // with the same link as the row's button. The ticks last until the end of the day on this phone (lib/day-ticks.ts);
  // kept by student id, so a family is ticked when any of its children is.
  const companyDay = p.country ? localNow(p.country, now).date : ''
  const feeUrl = (r: FeeRow<S>) => p.reminderUrl(r.students[0], r.students)
  const feeByKey = new Map(fees.dueThisWeek.map(r => [r.key, r]))
  const feeSendable = fees.dueThisWeek.filter(r => feeUrl(r))
  const [feesOpened, tickFees] = useDayTicks('fees', p.companyId, companyDay)
  const feeOpened = (r: FeeRow<S>) => r.students.some(s => feesOpened.has(s.id))
  const [feeRefreshing, setFeeRefreshing] = useState(false)
  const [feeNote, setFeeNote] = useState('')
  const feeTodo = feeSendable.filter(r => !feeOpened(r))
  // Birthday wishes (app/birthdays-card.tsx) use the same run: one at a time on the page
  const [wished, tickWished] = useDayTicks('birthdays', p.companyId, companyDay)
  const wishUrl = (s: S) => birthdayUrl(s, p.companyName, p.country)
  const birthdayById = new Map(companyDay ? birthdaysOn(students, companyDay).map(s => [s.id, s]) : [])
  const openWish = (id: string) => {
    const s = birthdayById.get(id)
    const url = s && wishUrl(s)
    if (!url) return
    window.open(url, '_blank', 'noopener')
    tickWished([id])
  }
  const sendRun = useSendRun<'fees' | 'birthdays'>(p.branchFilter, (kind, id) => {
    if (kind === 'birthdays') { const s = birthdayById.get(id); return !!s && !!wishUrl(s) && !wished.has(id) }
    const r = feeByKey.get(id)
    return !!r && !!feeUrl(r) && !feeOpened(r)
  })
  // Straight from the tap (never after an await: phones block that as a pop-up)
  const openFeeChat = (r: FeeRow<S>) => {
    const url = feeUrl(r)
    if (!url) return
    window.open(url, '_blank')
    tickFees(r.students.map(s => s.id))
  }
  // Read the fees again first, so a family that paid on another phone isn't reminded; the first chat opens on Next
  const startFeeRun = async () => {
    if (feeRefreshing) return
    setFeeRefreshing(true)
    setFeeNote('')
    const fresh = await p.onRefreshFees().catch(() => null)
    setFeeRefreshing(false)
    if (!fresh) { setFeeNote("Couldn't refresh the fees. Try again."); return }
    const rows = feesToCollect({ students: fresh.students.filter(p.inBranch), baseCurrency: p.currency, country: p.country, onHold: fresh.onHold }).dueThisWeek
      .filter(r => feeUrl(r) && !feeOpened(r))
    if (rows.length) sendRun.start('fees', rows.map(r => r.key))
    else setFeeNote('Nobody left to remind.')
  }

  // ---- 3. Needs attention ----
  const notSeenRows = presence ? notSeen({ students, lastPresentByStudent: presence.last, attendanceSince: presence.since, today: todayIso, holds: p.allHolds || {} }) : []
  // Passed students without a certificate (this branch, active students): one row per passed result
  const studentById = new Map(students.map(s => [s.id, s]))
  const certPendingRows = (certPending || []).flatMap(r => { const s = studentById.get(r.student_id); return s ? [{ result: r, student: s }] : [] })
  const certStudents = new Set(certPendingRows.map(r => r.student.id)).size
  // On hold (this branch): count → the On hold list; flags anyone past their expected-back day
  const heldStudents = students.filter(s => p.holdMap?.[s.id])
  // Monthly line: on hold some time this month (hold days inside the month)
  const monthStart = `${todayIso.slice(0, 8)}01`
  const heldThisMonth = students.filter(s => (p.allHolds?.[s.id] || []).some(h => h.started_on <= todayIso && (!h.ended_on || h.ended_on > monthStart))).length
  const heldOverdue = heldStudents.filter(s => expectedBackText(p.holdMap![s.id], todayIso, p.country)?.overdue)
  const [showNotSeen, setShowNotSeen] = useState(false)
  const enquiries = p.leadSummary ? p.leadSummary.dueToday + p.leadSummary.overdue : 0
  const windowStart = localDateIso(-ATTENDANCE_LOOKBACK_DAYS)
  const lastCameText = (s: S, last: string | null) => last
    ? `last came ${formatDate(last, p.country, 'dayMonth')}`
    : (s.created_at || '').slice(0, 10) < windowStart ? `not in the last ${ATTENDANCE_LOOKBACK_DAYS} days` : 'no classes yet'

  // ---- Manage sheet + Manage area ----
  const [sheetOpen, setSheetOpen] = useState(false)
  const [manageOpen, setManageOpen] = useState(false)
  const sheetRef = useRef<HTMLDivElement | null>(null)
  useEffect(() => {
    if (!sheetOpen) return
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setSheetOpen(false) }
    window.addEventListener('keydown', onKey)
    sheetRef.current?.querySelector<HTMLElement>('button')?.focus()
    return () => window.removeEventListener('keydown', onKey)
  }, [sheetOpen])
  const scrollToId = (id: string) => {
    // After the section has rendered
    setTimeout(() => document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 60)
  }
  const openManage = (key: ManageKey) => {
    setSheetOpen(false)
    setManageOpen(true)
    if (key === 'senseis') p.manage.onOpenSenseis()
    if (key === 'revenue') p.manage.onOpenRevenue()
    if (key === 'settings') p.manage.onToggleSettings(true)
    scrollToId(`manage-${key}`)
  }
  const go = (path: string) => { setSheetOpen(false); router.push(path) }
  const showTab = (tab: 'expiring' | 'expired' | 'on_hold') => { p.onShowTab(tab); scrollToId('dojo-students') }

  const money = (amount: number, cur: string | null) => formatMoney(amount, p.currency === null ? null : (cur || p.currency))

  const feeRow = (r: FeeRow<S>, kind: 'due' | 'lapsed') => {
    const first = r.students[0]
    const sub = [r.line, can.money ? money(r.amount, r.currency) : '',
      kind === 'due' ? `due ${formatDate(r.dueDate, p.country, 'dayMonth')}` : `lapsed ${formatDate(r.dueDate, p.country, 'dayMonth')}`]
      .filter(Boolean).join(' · ')
    const wa = kind === 'due' ? feeUrl(r) : null
    const opened = kind === 'due' && feeOpened(r)
    const tel = kind === 'lapsed' ? telHref(r.phone, p.country) : null
    return (
      <li key={r.key} className="flex items-center gap-3 py-2">
        <button type="button" data-nav onClick={() => p.onOpenClient(first.id)} className="flex items-center gap-3 flex-1 min-w-0 text-left">
          <span className={`w-9 h-9 rounded-full flex items-center justify-center text-xs font-bold flex-shrink-0 ${kind === 'due' ? 'bg-amber-900/60 text-amber-300' : 'bg-red-900/60 text-red-300'}`}>{initials(r.name)}</span>
          <span className="min-w-0">
            <span className="block text-sm text-white truncate">{opened && <span role="img" aria-label="Opened" className="text-green-400">✓ </span>}{r.name}</span>
            <span className="block text-xs text-gray-400 truncate">{sub}</span>
          </span>
        </button>
        {can.members && (
        <button type="button" data-testid="fee-mark-paid" onClick={() => p.onMarkPaid(r.students)} aria-label={`Mark ${r.name}'s fee paid`}
          className="h-11 px-3 flex-shrink-0 rounded-xl border border-gray-700 text-xs font-semibold text-gray-200 hover:bg-gray-800">
          Paid
        </button>
        )}
        {kind === 'due' ? (
          <button type="button" aria-label={`WhatsApp ${r.name}`}
            onClick={() => { if (wa) openFeeChat(r); else p.onOpenClient(first.id) }}
            className="w-11 h-11 flex-shrink-0 rounded-xl border border-green-700 text-green-400 hover:bg-green-900/30 flex items-center justify-center">
            <svg viewBox="0 0 24 24" fill="currentColor" className="w-5 h-5" aria-hidden="true"><path d="M12 2a10 10 0 0 0-8.6 15.1L2 22l5-1.3A10 10 0 1 0 12 2Zm0 18.2a8.2 8.2 0 0 1-4.2-1.2l-.3-.2-3 .8.8-2.9-.2-.3A8.2 8.2 0 1 1 12 20.2Zm4.5-6.1c-.2-.1-1.5-.7-1.7-.8-.2-.1-.4-.1-.6.1l-.8 1c-.1.2-.3.2-.5.1a6.7 6.7 0 0 1-3.3-2.9c-.3-.4.2-.4.7-1.3.1-.2 0-.3 0-.4l-.8-1.8c-.2-.5-.4-.4-.6-.4h-.5a1 1 0 0 0-.7.3 3 3 0 0 0-.9 2.2 5.2 5.2 0 0 0 1.1 2.7 11.8 11.8 0 0 0 4.5 4c1.7.7 2.4.8 3.2.6a2.8 2.8 0 0 0 1.8-1.3 2.3 2.3 0 0 0 .2-1.3c-.1-.1-.3-.2-.5-.3Z" /></svg>
          </button>
        ) : tel ? (
          <a href={tel} aria-label={`Call ${r.name}`}
            className="w-11 h-11 flex-shrink-0 rounded-xl border border-red-800 text-red-400 hover:bg-red-900/30 flex items-center justify-center">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} className="w-5 h-5" aria-hidden="true"><path strokeLinecap="round" strokeLinejoin="round" d="M2.3 6.8c0 8.3 6.6 15 14.9 15h2.3a2.2 2.2 0 0 0 2.2-2.3v-1.4c0-.5-.3-1-.8-1.1l-4.4-1.1c-.4-.1-.9 0-1.2.4l-1 1.3c-.3.4-.9.6-1.4.4a12.2 12.2 0 0 1-7.2-7.2c-.2-.5 0-1.1.4-1.4l1.3-1c.4-.3.5-.8.4-1.2L6.8 3.1c-.1-.5-.6-.8-1.1-.8H4.5a2.2 2.2 0 0 0-2.2 2.2v2.3Z" /></svg>
          </a>
        ) : (
          <button type="button" aria-label={`Call ${r.name}`} disabled title="No phone number saved"
            className="w-11 h-11 flex-shrink-0 rounded-xl border border-gray-800 text-gray-600 flex items-center justify-center">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} className="w-5 h-5" aria-hidden="true"><path strokeLinecap="round" strokeLinejoin="round" d="M2.3 6.8c0 8.3 6.6 15 14.9 15h2.3a2.2 2.2 0 0 0 2.2-2.3v-1.4c0-.5-.3-1-.8-1.1l-4.4-1.1c-.4-.1-.9 0-1.2.4l-1 1.3c-.3.4-.9.6-1.4.4a12.2 12.2 0 0 1-7.2-7.2c-.2-.5 0-1.1.4-1.4l1.3-1c.4-.3.5-.8.4-1.2L6.8 3.1c-.1-.5-.6-.8-1.1-.8H4.5a2.2 2.2 0 0 0-2.2 2.2v2.3Z" /></svg>
          </button>
        )}
      </li>
    )
  }

  const pill = (s: BatchState) => {
    switch (s.kind) {
      case 'done': return <span className="text-xs font-semibold px-2.5 py-1 rounded-full bg-green-900/50 text-green-400 whitespace-nowrap">{s.came} came</span>
      case 'missed': return <span className="text-xs font-semibold px-2.5 py-1 rounded-full bg-red-900/50 text-red-400 whitespace-nowrap">Not taken</span>
      case 'holiday': return <span data-testid="holiday-chip" className="text-xs font-semibold px-2.5 py-1 rounded-full bg-amber-900/40 text-amber-300 whitespace-nowrap">Holiday</span>
      case 'upcoming': return <span className="text-xs px-2.5 py-1 rounded-full bg-gray-800 text-gray-400 whitespace-nowrap">Starts {s.startsLabel}</span>
      default: return <span className="text-xs font-semibold px-2.5 py-1 rounded-full bg-orange-900/40 text-orange-400 whitespace-nowrap">Take attendance</span>
    }
  }

  const sheetItem = (label: string, onClick: () => void, hint?: string) => (
    <li>
      <button type="button" onClick={onClick}
        className="w-full min-h-[44px] flex items-center justify-between gap-3 px-4 py-3 text-left text-sm text-white hover:bg-gray-800 rounded-xl">
        <span>{label}{hint && <span className="block text-xs text-gray-500">{hint}</span>}</span>
        <span className="text-gray-500" aria-hidden="true">→</span>
      </button>
    </li>
  )

  const skeleton = <div className="h-24 rounded-2xl bg-gray-900 border border-gray-800 animate-pulse" aria-hidden="true" />
  const attentionHasRows = notSeenRows.length > 0 || p.beltsOn || enquiries > 0 || !!p.formsWaiting || heldStudents.length > 0 || certPendingRows.length > 0

  return (
    <>
      {/* Header */}
      <div className="bg-gray-900 border-b border-gray-800 px-4 sm:px-8 pt-4 pb-3 space-y-3">
        <div className="flex items-center gap-3">
          {p.photoUrl ? (
            <StaffAvatar url={p.photoUrl} name={p.ownerName || p.companyName} />
          ) : p.logoUrl && (
            <img src={p.logoUrl} alt={p.companyName} className="w-10 h-10 sm:w-12 sm:h-12 rounded-xl object-cover border border-gray-700" />
          )}
          <div className="flex-1 min-w-0">
            <h1 className="text-xl sm:text-2xl font-bold text-white truncate">{p.ownerName || p.companyName || 'CoachBoard'}</h1>
            {p.roleLabel && <p className="text-xs text-gray-400 truncate" data-testid="signed-in-as">{p.subLine ?? (p.ownerName ? `${p.companyName || 'CoachBoard'} · ${p.roleLabel}` : p.roleLabel)}</p>}
          </div>
          <button type="button" aria-label="Manage menu" aria-haspopup="dialog" aria-expanded={sheetOpen} onClick={() => setSheetOpen(true)}
            className="w-11 h-11 flex-shrink-0 rounded-xl border border-gray-700 text-gray-300 hover:border-gray-500 hover:text-white flex items-center justify-center text-xl leading-none">
            ⋯
          </button>
        </div>
        {showSwitcher && (
          <div className="flex gap-1.5 flex-wrap" role="group" aria-label="Branch">
            {[{ id: 'all', label: 'All' }, ...activeBranches.map(b => ({ id: b.id, label: b.name })),
              ...(noBranchCount > 0 ? [{ id: 'none', label: 'No branch' }] : [])].map(chip => (
              <button key={chip.id} type="button" onClick={() => p.onBranchChange(chip.id)} aria-pressed={p.branchFilter === chip.id}
                className={`text-xs px-3 py-2 rounded-full border transition ${p.branchFilter === chip.id ? 'bg-orange-500 border-orange-500 text-white' : 'bg-gray-900 border-gray-700 text-gray-300 hover:border-gray-500'}`}>
                {chip.label}
              </button>
            ))}
          </div>
        )}
        {can.members && (
        <button type="button" data-testid="add-member-open" onClick={p.onAddStudent}
          className="w-full min-h-[44px] bg-white hover:bg-gray-100 text-gray-900 text-sm font-semibold rounded-xl transition">
          + Add {mw.one}
        </button>
        )}
      </div>

      {p.banners}

      {p.loading ? (
        <div className="px-4 sm:px-8 pt-3 space-y-3" aria-busy="true">
          <span className="sr-only" role="status">Loading…</span>
          {skeleton}{skeleton}{skeleton}
        </div>
      ) : (
        <>
          {/* 1. Today */}
          <div className="px-4 sm:px-8 pt-3">
            <div className={card}>
              <div className="flex items-baseline justify-between gap-3 flex-wrap">
                <h2 className="text-sm font-semibold text-white">Today · {formatDate(now, p.country, 'weekday')}</h2>
                <span className="flex gap-3">
                  <button type="button" data-nav onClick={() => router.push('/company/attendance/today')} className={linkBtn}>All of today →</button>
                  <button type="button" data-nav onClick={() => router.push('/company/attendance')} className={linkBtn}>This month →</button>
                  <button type="button" data-nav data-testid="class-reports-link" onClick={() => router.push('/company/attendance/reports')} className={linkBtn}>Reports →</button>
                </span>
              </div>
              {batchRows.length === 0 ? (
                <p className="text-sm text-gray-500 mt-1">No batches today.</p>
              ) : (
                <>
                  <p className="text-xs text-gray-400 mt-0.5 mb-2">{summary}</p>
                  <ul className="divide-y divide-gray-800">
                    {batchRows.map(({ b, state, by }) => (
                      <li key={b.id}>
                        <button type="button" data-nav onClick={() => router.push(`/company/attendance/${b.id}`)}
                          className="w-full min-h-[44px] flex items-center gap-3 py-2.5 text-left hover:bg-gray-800/40 rounded-lg">
                          <span className="w-16 flex-shrink-0 text-xs text-gray-400">{timeLabel(b.start_time, p.country) || '—'}</span>
                          <span className="flex-1 min-w-0">
                            <span className="block text-sm text-white truncate">{b.name}</span>
                            {(activeBranches.length > 1 || (state.kind === 'done' && by)) && (
                              <span className="block text-xs text-gray-500 truncate">
                                {[activeBranches.length > 1 ? branchName(b.branch_id) : '', state.kind === 'done' && by ? `by ${by}` : ''].filter(Boolean).join(' · ')}
                              </span>
                            )}
                            {state.kind === 'holiday' && (
                              <span className="block text-xs text-amber-300 truncate">No classes — {state.name}</span>
                            )}
                            {state.kind === 'missed' && (
                              <span className="block text-xs text-red-400">Ended {state.endedLabel}, no roll call yet</span>
                            )}
                          </span>
                          {pill(state)}
                        </button>
                      </li>
                    ))}
                  </ul>
                </>
              )}
              {/* End of the day: who didn't come (holidays, leave and off days left out; lib/absences.ts) */}
              <button type="button" data-nav data-testid="absentees-link" onClick={() => router.push('/company/absentees')}
                className="mt-3 w-full min-h-[44px] flex items-center justify-between gap-3 bg-gray-800/60 hover:bg-gray-800 border border-gray-700 rounded-xl px-4 py-2.5 text-left">
                <span className="text-sm text-white">Today&apos;s absentees</span>
                <span className="text-xs text-green-400">Message parents →</span>
              </button>
            </div>
          </div>

          {/* 2. Fees to collect (not with fees off) */}
          {can.fees !== false && <div className="px-4 sm:px-8 pt-3">
            <div className={card}>
              <h2 className="text-sm font-semibold text-white">Fees to collect</h2>
              {fees.dueThisWeek.length === 0 && fees.lapsed.length === 0 && fees.balances.length === 0 ? (
                <p className="text-sm text-gray-400 mt-1">All fees are up to date.</p>
              ) : (
                <>
                  {can.money ? (<>
                  <p className="text-2xl font-bold text-amber-400 mt-1">{formatMoneyByCurrency(fees.totals.byCurrency, p.currency)}</p>
                  <p className="text-xs text-gray-500">from {fees.totals.parents} parent{fees.totals.parents === 1 ? '' : 's'}</p>
                  {p.currency !== null && fees.split.length > 0 && <p className="text-xs text-gray-400 mt-0.5" data-testid="fees-split">{feeSplitText(fees.split)}</p>}
                  </>) : (
                  <p className="text-xs text-gray-500 mt-1">{fees.totals.parents} parent{fees.totals.parents === 1 ? '' : 's'} to follow up</p>
                  )}
                  {fees.dueThisWeek.length > 0 && (
                    <div className="mt-3">
                      <div className="flex items-center justify-between gap-3">
                        <p className="text-xs text-gray-500 uppercase tracking-wider">Due this week · {fees.dueThisWeek.length}</p>
                        {feeSendable.length >= 2 && feeTodo.length > 0 && !sendRun.run && (
                          <button type="button" data-testid="fees-send-all" onClick={startFeeRun} disabled={feeRefreshing}
                            className="min-h-[44px] px-3 flex-shrink-0 rounded-xl bg-green-600 hover:bg-green-500 text-white text-xs font-semibold disabled:opacity-60">
                            {feeRefreshing ? 'Checking fees…' : `Send to all (${feeTodo.length})`}
                          </button>
                        )}
                      </div>
                      {feeSendable.length >= 2 && feeSendable.length < fees.dueThisWeek.length && (
                        <p className="text-xs text-gray-500" data-testid="fees-no-number">{fees.dueThisWeek.length - feeSendable.length} {fees.dueThisWeek.length - feeSendable.length === 1 ? 'has' : 'have'} no number</p>
                      )}
                      {feeNote && <p role="status" className="text-xs text-amber-300">{feeNote}</p>}
                      <ul className="divide-y divide-gray-800">{fees.dueThisWeek.slice(0, 3).map(r => feeRow(r, 'due'))}</ul>
                      {fees.dueThisWeek.length > 3 && (
                        <button type="button" onClick={() => showTab('expiring')} className={linkBtn}>+ {fees.dueThisWeek.length - 3} more · see Expiring</button>
                      )}
                    </div>
                  )}
                  {fees.lapsed.length > 0 && (
                    <div className="mt-3">
                      <p className="text-xs text-gray-500 uppercase tracking-wider">Lapsed · call the parent · {fees.lapsed.length}</p>
                      <ul className="divide-y divide-gray-800">{fees.lapsed.slice(0, 3).map(r => feeRow(r, 'lapsed'))}</ul>
                      {fees.lapsed.length > 3 && (
                        <button type="button" onClick={() => showTab('expired')} className={linkBtn}>+ {fees.lapsed.length - 3} more lapsed · see Expired</button>
                      )}
                    </div>
                  )}
                  {fees.balances.length > 0 && (
                    <div className="mt-3" data-testid="fees-balances">
                      <p className="text-xs text-gray-500 uppercase tracking-wider">Balances · {fees.balances.length}</p>
                      <BalanceList rows={fees.balances} country={p.country} currency={p.currency} onOpen={p.onOpenClient}
                        onCollect={can.members ? p.onCollectBalance : undefined} />
                    </div>
                  )}
                </>
              )}
            </div>
          </div>}

          {/* 3. Needs attention (only when a row has something) */}
          {attentionHasRows && (
            <div className="px-4 sm:px-8 pt-3">
              <div className={card}>
                <h2 className="text-sm font-semibold text-white mb-1">Needs attention</h2>
                <ul className="divide-y divide-gray-800">
                  {!!p.formsWaiting && (
                    <li>
                      <button type="button" data-nav data-testid="forms-waiting" onClick={() => router.push('/company/parent-form')}
                        className="w-full min-h-[44px] flex items-center justify-between gap-3 py-2.5 text-left">
                        <span className="text-sm text-white">{p.formsWaiting} new {p.formsWaiting === 1 ? 'form' : 'forms'} from parents</span>
                        <span className="text-gray-500" aria-hidden="true">→</span>
                      </button>
                    </li>
                  )}
                  {notSeenRows.length > 0 && (
                    <li>
                      <button type="button" onClick={() => setShowNotSeen(!showNotSeen)} aria-expanded={showNotSeen}
                        className="w-full min-h-[44px] flex items-center justify-between gap-3 py-2.5 text-left">
                        <span className="min-w-0">
                          <span className="block text-sm text-white">{notSeenRows.length} {notSeenRows.length === 1 ? one : many} not seen in {NOT_SEEN_DAYS}+ days</span>
                          <span className="block text-xs text-gray-500 truncate">{firstNamesLine(notSeenRows.map(r => r.student.full_name))}</span>
                        </span>
                        <span className={`text-gray-500 text-sm transition-transform inline-block ${showNotSeen ? 'rotate-180' : ''}`} aria-hidden="true">▾</span>
                      </button>
                      {showNotSeen && (
                        <ul className="pb-2">
                          {notSeenRows.map(({ student, lastPresent }) => (
                            <li key={student.id}>
                              <button type="button" data-nav onClick={() => p.onOpenClient(student.id)}
                                className="w-full min-h-[44px] flex items-center justify-between gap-3 px-2 py-2 text-left hover:bg-gray-800/50 rounded-lg">
                                <span className="min-w-0">
                                  <span className="block text-sm text-gray-200 truncate">{student.full_name}</span>
                                  {batchName(student.batch_id) && <span className="block text-xs text-gray-500 truncate">{batchName(student.batch_id)}</span>}
                                </span>
                                <span className="text-xs text-gray-400 whitespace-nowrap">{lastCameText(student, lastPresent)}</span>
                              </button>
                            </li>
                          ))}
                        </ul>
                      )}
                    </li>
                  )}
                  {heldStudents.length > 0 && (
                    <li>
                      <button type="button" data-testid="on-hold-card" onClick={() => showTab('on_hold')}
                        className="w-full min-h-[44px] flex items-center justify-between gap-3 py-2.5 text-left">
                        <span className="min-w-0">
                          <span className="block text-sm text-white">On hold: {heldStudents.length}</span>
                          {heldOverdue.length > 0
                            ? <span className="block text-xs text-red-400 truncate">Past expected back: {firstNamesLine(heldOverdue.map(s => s.full_name))}</span>
                            : <span className="block text-xs text-gray-500 truncate">{firstNamesLine(heldStudents.map(s => s.full_name))}</span>}
                        </span>
                        <span className="text-gray-500" aria-hidden="true">→</span>
                      </button>
                    </li>
                  )}
                  {p.beltsOn && (
                    <li>
                      <button type="button" data-nav data-testid="grading-link"
                        onClick={() => router.push(grading?.exam ? `/company/grading/${grading.exam.id}` : '/company/grading')}
                        className="w-full min-h-[44px] flex items-center justify-between gap-3 py-2.5 text-left">
                        <span className="min-w-0">
                          {!grading ? (
                            <span className="block text-sm text-gray-400">Grading exams</span>
                          ) : grading.exam ? (
                            <>
                              <span className="block text-sm text-white">Grading exam · {formatDate(grading.exam.exam_date, p.country, 'weekday')}</span>
                              <span className="block text-xs text-gray-500 truncate">
                                {[grading.exam.venue || '', pickedCount ? `${pickedCount} ${pickedCount === 1 ? one : many} picked` : `No ${many} picked yet`].filter(Boolean).join(' · ')}
                              </span>
                            </>
                          ) : (
                            <span className="block text-sm text-gray-400">No grading exam scheduled</span>
                          )}
                        </span>
                        <span className="text-gray-500" aria-hidden="true">→</span>
                      </button>
                    </li>
                  )}
                  {certPendingRows.length > 0 && (
                    <li>
                      <button type="button" data-testid="cert-pending-card" onClick={() => setShowCertPending(!showCertPending)} aria-expanded={showCertPending}
                        className="w-full min-h-[44px] flex items-center justify-between gap-3 py-2.5 text-left">
                        <span className="min-w-0">
                          <span className="block text-sm text-white">{certStudents} passed {certStudents === 1 ? one : many} without a certificate</span>
                          <span className="block text-xs text-gray-500 truncate">{firstNamesLine(certPendingRows.map(r => r.student.full_name))}</span>
                        </span>
                        <span className={`text-gray-500 text-sm transition-transform inline-block ${showCertPending ? 'rotate-180' : ''}`} aria-hidden="true">▾</span>
                      </button>
                      {showCertPending && (
                        <ul className="pb-2">
                          {certPendingRows.map(({ result, student }) => (
                            <li key={result.id}>
                              <button type="button" data-nav data-testid="cert-pending-row" onClick={() => p.onOpenClient(student.id)}
                                className="w-full min-h-[44px] flex items-center justify-between gap-3 px-2 py-2 text-left hover:bg-gray-800/50 rounded-lg">
                                <span className="min-w-0">
                                  <span className="block text-sm text-gray-200 truncate">{student.full_name}</span>
                                  <span className="block text-xs text-gray-500 truncate">Passed {p.beltRanks?.find(b => b.id === result.to_rank_id)?.belt_name || 'belt'}</span>
                                </span>
                                <span className="text-xs text-gray-400 whitespace-nowrap">{formatDate(result.exam_date, p.country, 'dayMonth')}</span>
                              </button>
                            </li>
                          ))}
                        </ul>
                      )}
                    </li>
                  )}
                  {enquiries > 0 && (
                    <li>
                      <button type="button" data-nav onClick={() => router.push('/company/leads')}
                        className="w-full min-h-[44px] flex items-center justify-between gap-3 py-2.5 text-left">
                        <span className="text-sm text-white">{enquiries} {enquiries === 1 ? 'enquiry' : 'enquiries'} to follow up today</span>
                        <span className="text-gray-500" aria-hidden="true">→</span>
                      </button>
                    </li>
                  )}
                </ul>
              </div>
            </div>
          )}

          {/* Birthdays today and in the next 7 days (hidden when there are none) */}
          {p.country && <BirthdaysCard students={students} now={now} companyName={p.companyName} country={p.country}
            beltRanks={p.beltsOn ? p.beltRanks ?? null : null} onOpen={p.onOpenClient}
            opened={wished} onWish={openWish} onSendAll={sendRun.run || feeRefreshing ? null : ids => sendRun.start('birthdays', ids)} />}
        </>
      )}

      {/* 4. Students: the existing table, unchanged (tabs, search, archived filter, row actions, testids) */}
      <div id="dojo-students" className="scroll-mt-2">{p.studentList}</div>

      {/* 5. Month line */}
      <div className="px-4 sm:px-8 pb-2 text-center text-xs text-gray-500 space-y-1">
        <p>
          {formatDate(now, p.country, 'monthLong')} so far{can.money ? <>: {p.monthByCurrency ? `${formatMoneyByCurrency(p.monthByCurrency, p.currency)} collected` : p.loading ? '…' : 'payments couldn’t be loaded'}</> : ''}
          {p.leadSummary && <> · {p.leadSummary.joinedThisMonth} {p.leadSummary.joinedThisMonth === 1 ? 'enquiry' : 'enquiries'} joined · {p.leadSummary.lostThisMonth} lost</>}
          {heldThisMonth > 0 && <span data-testid="month-on-hold"> · On hold this month: {heldThisMonth} {heldThisMonth === 1 ? one : many}</span>}
        </p>
        <button type="button" onClick={() => setSheetOpen(true)} className="text-orange-400 hover:text-orange-300 py-2">
          {can.money ? 'Revenue, ' : ''}{sw.many.toLowerCase()}, batches → Manage
        </button>
      </div>

      {/* Manage area: the existing sections, unchanged, collapsed at the bottom */}
      <div className="px-4 sm:px-8 pt-1 pb-2">
        <button type="button" onClick={() => setManageOpen(!manageOpen)} aria-expanded={manageOpen}
          className="w-full min-h-[44px] flex items-center justify-between text-left text-xs text-gray-500 uppercase tracking-wider border-t border-gray-800 pt-3">
          Manage
          <span className={`text-sm transition-transform inline-block ${manageOpen ? 'rotate-180' : ''}`} aria-hidden="true">▾</span>
        </button>
      </div>
      {manageOpen && (
        <div className="pb-10">
          {p.manage.senseis && <div id="manage-senseis" className="scroll-mt-2">{p.manage.senseis}</div>}
          {p.manage.managers && <div id="manage-managers" className="scroll-mt-2">{p.manage.managers}</div>}
          {p.manage.revenue && <div id="manage-revenue" className="scroll-mt-2">{p.manage.revenue}</div>}
          {p.manage.plan && <div id="manage-plan" className="scroll-mt-2">{p.manage.plan}</div>}
          <div id="manage-settings" className="px-4 sm:px-8 pt-3 scroll-mt-2">
            <button type="button" onClick={() => p.manage.onToggleSettings(!p.manage.settingsOpen)} aria-expanded={p.manage.settingsOpen}
              className={`${card} w-full flex items-center justify-between text-left`}>
              <span className="text-xs text-gray-500 uppercase tracking-wider">Settings</span>
              <span className={`text-gray-500 text-sm transition-transform inline-block ${p.manage.settingsOpen ? 'rotate-180' : ''}`} aria-hidden="true">▾</span>
            </button>
          </div>
          {p.manage.settingsOpen && p.manage.settings}
        </div>
      )}

      {/* Send to all: one chat at a time (room below the page so the bar covers nothing) */}
      {sendRun.run && <>
        <div className="h-28" aria-hidden="true" />
        <SendRunBar run={sendRun.run} help={SEND_RUN_HELP}
          name={(sendRun.kind === 'birthdays' ? birthdayById.get(sendRun.current || '')?.full_name : feeByKey.get(sendRun.current || '')?.name) ?? null}
          onOpen={() => {
            const id = sendRun.current || '', r = feeByKey.get(id)
            if (sendRun.kind === 'birthdays') openWish(id)
            else if (r) openFeeChat(r)
            sendRun.step('opened')
          }}
          onSkip={() => sendRun.step('skipped')} onClose={sendRun.stop} />
      </>}

      {/* Manage sheet (⋯ or the month line's link): closes on Close, a tap outside, or Escape */}
      {sheetOpen && (
        <div className="fixed inset-0 z-40 bg-black/60 flex items-end justify-center" onClick={() => setSheetOpen(false)}>
          <div ref={sheetRef} role="dialog" aria-modal="true" aria-label="Manage"
            onClick={e => e.stopPropagation()}
            className="w-full max-w-lg bg-gray-900 border-t border-gray-700 rounded-t-2xl px-3 pt-3 pb-6 max-h-[85vh] overflow-y-auto">
            <p className="px-4 pt-1 pb-1 text-xs text-gray-500 uppercase tracking-wider">Dojo</p>
            <ul>
              {p.manage.senseis && sheetItem(sw.many, () => openManage('senseis'))}
              {p.manage.managers && sheetItem(p.manage.managersLabel || 'Managers', () => openManage('managers'))}
              {p.manage.staffAttendance && sheetItem('Staff attendance', () => go('/company/staff'), 'Check-ins, shifts, school visits')}
              {sheetItem('Branches & batches', () => go('/company/batches'))}
              {sheetItem('Attendance this month', () => go('/company/attendance'))}
              {can.training && sheetItem('Class activities', () => go('/company/activities'))}
              {sheetItem('Holidays', () => go('/company/holidays'))}
              {sheetItem('Class reports', () => go('/company/attendance/reports'))}
              {p.beltsOn && sheetItem('Grading exams', () => go('/company/grading'))}
              {can.leads && sheetItem('Enquiries', () => go('/company/leads'))}
              {can.members && sheetItem('Parent form', () => go('/company/parent-form'), 'Link and QR code for students not on the app yet')}
              {can.money && sheetItem('Money', () => go('/company/money'), 'Every payment, still due, CSV')}
              {p.manage.revenue && sheetItem('Revenue & fee plans', () => openManage('revenue'))}
            </ul>
            <p className="px-4 pt-3 pb-1 text-xs text-gray-500 uppercase tracking-wider">Account</p>
            <ul>
              {p.manage.plan && sheetItem('CoachBoard plan', () => openManage('plan'))}
              {sheetItem('Settings', () => openManage('settings'), p.settingsHint)}
              <li>
                <button type="button" data-nav onClick={() => { setSheetOpen(false); p.onLogout() }}
                  className="w-full min-h-[44px] px-4 py-3 text-left text-sm text-red-400 hover:bg-gray-800 rounded-xl">
                  Log out
                </button>
              </li>
            </ul>
            <button type="button" onClick={() => setSheetOpen(false)}
              className="w-full min-h-[44px] mt-3 bg-gray-800 hover:bg-gray-700 text-white text-sm rounded-xl">
              Close
            </button>
          </div>
        </div>
      )}
    </>
  )
}
