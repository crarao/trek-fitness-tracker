'use client'

// Gym monthly report (8 Dec 2026, ROADMAP #126) at the top of Monthly reports (app/company/reports/page.tsx):
// PT numbers and action lists for the picked month, with a PDF. Past months are saved once as JSON in
// monthly_reports (the first time they're opened) and read from there; Recalculate (with a confirm) refreshes the
// saved copy. The current month is live and never saved. The membership section is always live and only shown
// with the gym's switch on (companies.membership_reports_enabled) to people who can see money. No AI.
// Numbers: lib/gym-report.ts; reads: lib/gym-report-load.ts; PDF: lib/gym-report-pdf.ts.
import { useCallback, useEffect, useState } from 'react'
import { supabase } from '@/lib/supabase'
import { type Country, formatDate } from '@/lib/locale'
import { formatMoney } from '@/lib/currency'
import { isCoachCompany } from '@/lib/company-type'
import { staffWord } from '@/lib/labels'
import {
  type GymReportData, type MembershipSection, type TileKey, istToday, isCurrentMonth, monthKey, prevMonth, monthRange,
  usableSnapshot, tileChange, capped, REGULAR_SESSIONS, AT_RISK_DAYS, REPORT_VERSION,
} from '@/lib/gym-report'
import { computeGymReport, computeMembershipSection } from '@/lib/gym-report-load'
import type { GymReportPdfInput, PdfSection, PdfTile } from '@/lib/gym-report-pdf'
import { feesOn } from '@/lib/features'

export type GymReportCompany = {
  id: string; name: string; country?: string | null; currency?: string | null; logo_url?: string | null
  company_type?: string | null; business_type?: string | null; membership_reports_enabled?: boolean | null
  fees_enabled?: boolean | null
}
type Saved = { generated_at: string | null } | null
type Mode = 'live' | 'saved' | 'unsaved'   // unsaved = past month, table not there yet (SQL not run) or save failed

const card = 'bg-gray-900 rounded-2xl border border-gray-800'

function List({ title, testid, rows, more, empty }: { title: string; testid: string; rows: string[]; more: number; empty: string }) {
  return (
    <div className={`${card} p-4`} data-testid={testid}>
      <p className="text-sm font-semibold mb-2">{title}</p>
      {rows.length ? (
        <ul className="divide-y divide-gray-800">
          {rows.map((r, i) => <li key={i} className="py-2 text-sm text-gray-200">{r}</li>)}
        </ul>
      ) : <p className="text-sm text-gray-500">{empty}</p>}
      {more > 0 && <p className="text-xs text-gray-500 mt-2">+{more} more</p>}
    </div>
  )
}

export default function GymReport({ company, month, country, meId, role, canMoney }: {
  company: GymReportCompany; month: string; country: Country; meId: string; role: string; canMoney: boolean
}) {
  const [data, setData] = useState<GymReportData | null>(null)
  const [prev, setPrev] = useState<GymReportData | null>(null)
  const [saved, setSaved] = useState<Saved>(null)
  const [mode, setMode] = useState<Mode>('live')
  const [problem, setProblem] = useState('')
  const [members, setMembers] = useState<MembershipSection | null>(null)
  const [memberProblem, setMemberProblem] = useState('')
  const [confirm, setConfirm] = useState(false)
  const [busy, setBusy] = useState<'recalc' | 'pdf' | null>(null)
  const [note, setNote] = useState('')

  const solo = isCoachCompany(company)
  const coachWord = staffWord(company.business_type)
  // Fee section: the report switch, fees on (lib/features.ts) and a login that sees money
  const showMembership = !!company.membership_reports_enabled && feesOn(company) && canMoney
  const compute = useCallback((today: string) => computeGymReport(supabase, {
    companyId: company.id, month, today, role, soloCoach: solo,
  }), [company.id, month, role, solo])

  // The month's report: live (current month), else the saved copy, else worked out and saved now
  useEffect(() => {
    let live = true
    setData(null); setPrev(null); setSaved(null); setProblem(''); setConfirm(false); setNote('')
    ;(async () => {
      try {
        const today = istToday()
        const prevQ = await supabase.from('monthly_reports').select('data')
          .eq('company_id', company.id).eq('month', monthKey(prevMonth(month))).maybeSingle()
        const tableOk = !prevQ.error
        if (!live) return
        setPrev(tableOk && usableSnapshot(prevQ.data?.data) ? prevQ.data!.data as GymReportData : null)

        if (isCurrentMonth(month, today)) {
          const d = await compute(today)
          if (live) { setData(d); setMode('live') }
          return
        }
        if (tableOk) {
          const { data: row } = await supabase.from('monthly_reports').select('id, data, generated_at')
            .eq('company_id', company.id).eq('month', monthKey(month)).maybeSingle()
          if (!live) return
          if (row && usableSnapshot(row.data)) {
            setData(row.data as GymReportData); setSaved({ generated_at: row.generated_at }); setMode('saved')
            return
          }
          // First open (or an older report shape): work it out and save it
          const d = await compute(today)
          const fields = { data: d, generated_at: new Date().toISOString(), generated_by: meId, report_version: REPORT_VERSION }
          const res = row
            ? await supabase.from('monthly_reports').update(fields).eq('id', row.id).select('generated_at')
            : await supabase.from('monthly_reports').insert({ company_id: company.id, month: monthKey(month), ...fields }).select('generated_at')
          if (!live) return
          if (!res.error && res.data?.length) {
            setData(d); setSaved({ generated_at: res.data[0].generated_at }); setMode('saved')
            return
          }
          if (res.error?.code === '23505') {
            // Someone else saved it at the same moment: show theirs
            const again = await supabase.from('monthly_reports').select('data, generated_at')
              .eq('company_id', company.id).eq('month', monthKey(month)).maybeSingle()
            if (live && again.data && usableSnapshot(again.data.data)) {
              setData(again.data.data as GymReportData); setSaved({ generated_at: again.data.generated_at }); setMode('saved')
              return
            }
          }
          if (live) { setData(d); setMode('unsaved'); setNote("Couldn't save this month's report. The numbers below are worked out now.") }
          return
        }
        const d = await compute(today)
        if (live) { setData(d); setMode('unsaved') }
      } catch (e) {
        if (live) setProblem("Couldn't make the report: " + (e instanceof Error ? e.message : 'refresh to try again'))
      }
    })()
    return () => { live = false }
  }, [company.id, month, meId, compute])

  // Membership section: always live, never saved
  useEffect(() => {
    setMembers(null); setMemberProblem('')
    if (!showMembership) return
    let live = true
    computeMembershipSection(supabase, { companyId: company.id, month, today: istToday(), baseCurrency: company.currency || 'INR' })
      .then(m => { if (live) setMembers(m) })
      .catch(() => { if (live) setMemberProblem("Couldn't load the membership numbers.") })
    return () => { live = false }
  }, [showMembership, company.id, company.currency, month])

  const recalculate = async () => {
    setConfirm(false)
    setBusy('recalc')
    try {
      const d = await compute(istToday())
      const { data: rows, error } = await supabase.from('monthly_reports')
        .update({ data: d, generated_at: new Date().toISOString(), generated_by: meId, report_version: REPORT_VERSION })
        .eq('company_id', company.id).eq('month', monthKey(month)).select('generated_at')
      if (error || !rows?.length) throw new Error(error?.message || 'not allowed for your login')
      setData(d); setSaved({ generated_at: rows[0].generated_at }); setNote('✓ Recalculated with today\'s data')
    } catch (e) {
      setNote("Couldn't recalculate: " + (e instanceof Error ? e.message : 'try again'))
    }
    setBusy(null)
  }

  // ── Words ─────────────────────────────────────────────────────────────────────────────────────────────
  const date = (d: string | null | undefined, style: 'dayMonth' | 'medium' = 'dayMonth') => (d ? formatDate(d, country, style) : '')
  const money = (list: { currency: string; amount: number }[]) =>
    list.length ? list.map(x => formatMoney(x.amount, x.currency)).join(' · ') : formatMoney(0, company.currency || 'INR')
  const monthTitle = formatDate(monthRange(month).from, country, 'monthYear') // "Nov 2026"
  const monthLong = `${formatDate(monthRange(month).from, country, 'monthLong')} ${month.slice(0, 4)}`
  const statusText = mode === 'live' ? 'So far — updates live'
    : mode === 'saved' ? `Saved on ${date(saved?.generated_at, 'medium')}`
    : 'Not saved yet — worked out now'
  const changeText = (key: TileKey) => {
    if (!data) return '–'
    const c = tileChange(data, prev, key)
    return c ? (c.arrow === '–' ? '– same as last month' : `${c.arrow} ${c.text}`) : '–'
  }
  const roleLabel = (r: string) => r === 'company_admin' ? ' (owner)' : r === 'partner' ? ' (manager)' : ''

  const tiles: (PdfTile & { key: string; change: string })[] = data ? [
    { key: 'active', label: 'Active PT clients', value: String(data.tiles.activePt), sub: `+${data.tiles.newPt} new, −${data.tiles.droppedPt} dropped`, change: changeText('activePt') },
    { key: 'sessions', label: 'Sessions logged', value: String(data.tiles.sessions), sub: data.clientLogged ? `${data.clientLogged} logged by clients` : null, change: changeText('sessions') },
    { key: 'regular', label: 'Regular clients', value: data.tiles.regularPct == null ? '—' : `${data.tiles.regularPct}%`, sub: `${data.tiles.regularCount} of ${data.tiles.regularBase} with ${REGULAR_SESSIONS}+ sessions`, change: changeText('regularPct') },
    { key: 'progressing', label: 'Clients progressing', value: String(data.tiles.progressing), sub: 'lifted heavier than last month', change: changeText('progressing') },
  ] : []

  const atRisk = data ? capped(data.atRisk) : null
  const stalled = data ? capped(data.stalled) : null
  const low = data?.lowLogging ? capped(data.lowLogging) : null
  const renewals = members ? capped(members.renewals) : null
  const atRiskLine = (r: GymReportData['atRisk'][number]) =>
    [r.name, r.coach, r.lastSession ? `last session ${date(r.lastSession)}` : 'no sessions yet'].filter(Boolean).join(' · ')
  const stalledLine = (r: GymReportData['stalled'][number]) =>
    [r.name, r.coach, `${r.sessions} sessions`, r.reason === 'no_weights' ? 'no weights logged' : 'same weights as last month'].filter(Boolean).join(' · ')
  const lowLine = (r: { name: string; sessions: number }) => `${r.name} · ${r.sessions} session${r.sessions === 1 ? '' : 's'} (average ${data?.avgPerCoach ?? 0})`
  const renewalLine = (r: MembershipSection['renewals'][number]) =>
    [r.name, `ends ${date(r.endDate)}`, r.plan, r.amount ? formatMoney(r.amount, r.currency) : null].filter(Boolean).join(' · ')
  const footnotes = data ? [
    'Clients progressing / stalled: based on matching exercise names (trimmed, lower case), heaviest set this month vs last month.',
    `At risk = no session in the last ${AT_RISK_DAYS} days (as of ${date(data.asOf, 'medium')}). Regular = ${REGULAR_SESSIONS}+ sessions in the month. Clients on hold are left out of the lists and the regular %.`,
  ] : []

  const downloadPdf = async () => {
    if (!data) return
    setBusy('pdf')
    try {
      const sections: PdfSection[] = []
      if (data.coaches) sections.push({
        title: `Sessions per ${coachWord.one.toLowerCase()}`,
        table: { head: [coachWord.one, 'Sessions', 'Clients trained'], rows: data.coaches.map(c => [`${c.name}${roleLabel(c.role)}`, String(c.sessions), String(c.clients)]) },
        empty: 'No sessions logged by staff this month.',
      })
      sections.push({ title: 'At risk', lines: atRisk!.rows.map(atRiskLine), more: atRisk!.more, empty: 'No clients at risk this month 👍' })
      sections.push({ title: 'Progress stalled', lines: stalled!.rows.map(stalledLine), more: stalled!.more, empty: 'No stalled clients this month 👍' })
      if (low) sections.push({ title: 'Low logging', lines: low.rows.map(lowLine), more: low.more, empty: `Every ${coachWord.one.toLowerCase()} logged at least half the average 👍` })
      if (members) {
        sections.push({
          title: 'Membership',
          lines: [
            `Fees collected: ${money(members.collected)} (${members.collectedCount} payment${members.collectedCount === 1 ? '' : 's'})`,
            `Balances due: ${members.balances.length}${members.balances.length ? ` · ${money(members.balanceTotal)}` : ''}`,
            `Overdue: ${members.overdue.length}${members.overdue.length ? ` · ${money(members.overdueTotal)}` : ''}`,
            `Renewals due in the next 30 days: ${members.renewals.length}`,
          ],
        })
        sections.push({ title: 'Renewals due (next 30 days)', lines: renewals!.rows.map(renewalLine), more: renewals!.more, empty: 'No renewals due in the next 30 days.' })
      }
      const input: GymReportPdfInput = {
        companyName: company.name, logoUrl: company.logo_url, title: monthLong, status: statusText,
        tiles: tiles.map(t => ({ label: t.label, value: t.value, sub: t.sub, change: t.change })),
        sections, footnotes,
      }
      const { downloadGymReportPdf } = await import('@/lib/gym-report-pdf')
      const safe = company.name.trim().replace(/[^\w]+/g, '-').replace(/^-|-$/g, '') || 'gym'
      await downloadGymReportPdf(input, `${safe}-monthly-report-${month}.pdf`)
    } catch (e) {
      setNote("Couldn't make the PDF: " + (e instanceof Error ? e.message : 'try again'))
    }
    setBusy(null)
  }

  // ── Screen ────────────────────────────────────────────────────────────────────────────────────────────
  if (problem) return <p className="text-sm text-amber-400">{problem}</p>
  if (!data) return <div className={`${card} p-4`}><p className="text-sm text-gray-500">Making the {monthTitle} report…</p></div>

  return (
    <section className="space-y-3" data-testid="gym-report">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 className="text-base font-bold">Gym report · {monthLong}</h2>
          <p className={`text-xs mt-0.5 ${mode === 'live' ? 'text-orange-300' : 'text-gray-500'}`} data-testid="gym-report-status">{statusText}</p>
        </div>
        <button type="button" onClick={downloadPdf} disabled={!!busy} data-testid="gym-report-pdf"
          className="shrink-0 text-xs font-semibold bg-orange-500 hover:bg-orange-400 rounded-lg px-3 py-2 min-h-[40px] disabled:opacity-50">
          {busy === 'pdf' ? 'Making…' : 'Download PDF'}
        </button>
      </div>
      {note && <p className="text-xs text-gray-400" role="status">{note}</p>}

      <div className="grid grid-cols-2 gap-3">
        {tiles.map(t => (
          <div key={t.key} className={`${card} p-3`} data-testid={`gym-report-tile-${t.key}`}>
            <p className="text-[11px] text-gray-500 uppercase tracking-wider">{t.label}</p>
            <p className="text-2xl font-bold mt-1" data-testid={`gym-report-value-${t.key}`}>{t.value}</p>
            {t.sub && <p className="text-[11px] text-gray-400 mt-0.5">{t.sub}</p>}
            <p className={`text-[11px] mt-0.5 ${t.change.startsWith('▲') ? 'text-green-400' : t.change.startsWith('▼') ? 'text-red-400' : 'text-gray-500'}`}>{t.change}</p>
          </div>
        ))}
      </div>

      {data.coaches && (
        <div className={`${card} p-4`} data-testid="gym-report-coaches">
          <p className="text-sm font-semibold mb-2">Sessions per {coachWord.one.toLowerCase()}</p>
          {data.coaches.length ? (
            <table className="w-full text-sm">
              <thead><tr className="text-[11px] text-gray-500 uppercase tracking-wider">
                <th className="text-left font-medium pb-1">{coachWord.one}</th><th className="text-right font-medium pb-1">Sessions</th><th className="text-right font-medium pb-1">Clients</th>
              </tr></thead>
              <tbody className="divide-y divide-gray-800">
                {data.coaches.map(c => (
                  <tr key={c.id}><td className="py-1.5">{c.name}<span className="text-gray-500">{roleLabel(c.role)}</span></td>
                    <td className="py-1.5 text-right">{c.sessions}</td><td className="py-1.5 text-right">{c.clients}</td></tr>
                ))}
              </tbody>
            </table>
          ) : <p className="text-sm text-gray-500">No sessions logged by staff this month.</p>}
        </div>
      )}

      <List title={`At risk · no session in ${AT_RISK_DAYS} days`} testid="gym-report-at-risk" rows={atRisk!.rows.map(atRiskLine)} more={atRisk!.more} empty="No clients at risk this month 👍" />
      <List title="Progress stalled" testid="gym-report-stalled" rows={stalled!.rows.map(stalledLine)} more={stalled!.more} empty="No stalled clients this month 👍" />
      {low && <List title="Low logging" testid="gym-report-low" rows={low.rows.map(lowLine)} more={low.more} empty={`Every ${coachWord.one.toLowerCase()} logged at least half the average 👍`} />}

      {showMembership && (
        <div className="space-y-3" data-testid="gym-report-membership">
          <p className="text-sm font-semibold pt-1">Membership <span className="text-xs text-gray-500 font-normal">· always live</span></p>
          {memberProblem ? <p className="text-sm text-amber-400">{memberProblem}</p> : !members ? <p className="text-sm text-gray-500">Loading…</p> : (
            <>
              <div className="grid grid-cols-2 gap-3">
                <div className={`${card} p-3`}><p className="text-[11px] text-gray-500 uppercase tracking-wider">Fees collected</p>
                  <p data-testid="gym-report-collected" className="text-xl font-bold mt-1">{money(members.collected)}</p>
                  <p className="text-[11px] text-gray-400">{members.collectedCount} payment{members.collectedCount === 1 ? '' : 's'}</p></div>
                <div className={`${card} p-3`}><p className="text-[11px] text-gray-500 uppercase tracking-wider">Balances due</p>
                  <p data-testid="gym-report-balances" className="text-xl font-bold mt-1">{members.balances.length}</p>
                  {members.balances.length > 0 && <p className="text-[11px] text-gray-400">{money(members.balanceTotal)}</p>}</div>
                <div className={`${card} p-3`}><p className="text-[11px] text-gray-500 uppercase tracking-wider">Overdue</p>
                  <p className="text-xl font-bold mt-1">{members.overdue.length}</p>
                  {members.overdue.length > 0 && <p className="text-[11px] text-gray-400">{money(members.overdueTotal)}</p>}</div>
              </div>
              <List title={`Renewals due in the next 30 days (${members.renewals.length})`} testid="gym-report-renewals" rows={renewals!.rows.map(renewalLine)} more={renewals!.more} empty="No renewals due in the next 30 days." />
            </>
          )}
        </div>
      )}

      <div className="text-[11px] text-gray-500 space-y-1">{footnotes.map(f => <p key={f}>{f}</p>)}</div>

      {mode === 'saved' && (
        confirm ? (
          <div className={`${card} p-3 space-y-2`}>
            <p className="text-sm">Recalculate {monthLong}? The saved numbers are replaced with today&apos;s data (sessions added or changed since will count).</p>
            <div className="flex gap-2">
              <button type="button" onClick={recalculate} data-testid="gym-report-recalc-confirm"
                className="flex-1 min-h-[44px] bg-orange-500 hover:bg-orange-400 rounded-xl text-sm font-semibold">Recalculate</button>
              <button type="button" onClick={() => setConfirm(false)}
                className="flex-1 min-h-[44px] bg-gray-800 hover:bg-gray-700 rounded-xl text-sm">Cancel</button>
            </div>
          </div>
        ) : (
          <button type="button" disabled={!!busy} onClick={() => setConfirm(true)} data-testid="gym-report-recalc"
            className="text-xs text-gray-400 hover:text-white underline disabled:opacity-50">
            {busy === 'recalc' ? 'Recalculating…' : 'Recalculate'}
          </button>
        )
      )}
    </section>
  )
}
