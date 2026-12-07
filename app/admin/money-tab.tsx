'use client'

// Super Admin → Money (7 Dec 2026, ROADMAP #119): CoachBoard income per month, built only on subscription_payments.
// Earned (default) = each payment spread over the months it covers, by months; Cash in = by date paid.
// Currencies kept separate. Test accounts left out unless ticked. Expenses come later. Rules: lib/platform-income.ts.

import { useEffect, useMemo, useState } from 'react'
import { supabase } from '@/lib/supabase'
import { type Country, formatDate, localDateIso } from '@/lib/locale'
import { formatMoney } from '@/lib/currency'
import { type SubscriptionPayment, SUBSCRIPTION_PAYMENT_COLUMNS, durationText } from '@/lib/subscription-payments'
import {
  type MoneyByCurrency, earnedByMonth, cashByMonth, byCompanyForMonth, paidInAdvance, lastMonths, gymStatuses,
  runRate, moneyEntries,
} from '@/lib/platform-income'

type Gym = { id: string; name: string; is_test?: boolean | null; is_active?: boolean | null; is_trial?: boolean | null; country?: string | null }

const money = (m: MoneyByCurrency | undefined, empty = '—') => {
  const e = moneyEntries(m)
  return e.length ? e.map(x => formatMoney(x.amount, x.currency)).join(' · ') : empty
}

export default function MoneyTab({ companies, country, onOpenCompany }: {
  companies: Gym[]
  country: Country
  onOpenCompany: (id: string) => void
}) {
  const today = localDateIso()
  const [rows, setRows] = useState<SubscriptionPayment[] | null>(null)
  const [missing, setMissing] = useState(false)
  const [view, setView] = useState<'earned' | 'cash'>('earned')
  const [includeTest, setIncludeTest] = useState(false)
  const [openMonth, setOpenMonth] = useState<string | null>(null)

  useEffect(() => {
    let live = true
    ;(async () => {
      const out: SubscriptionPayment[] = []
      for (let from = 0; ; from += 1000) {
        const { data, error } = await supabase.from('subscription_payments').select(SUBSCRIPTION_PAYMENT_COLUMNS)
          .is('voided_at', null).order('period_start').range(from, from + 999)
        if (!live) return
        if (error) { setMissing(true); setRows([]); return }
        out.push(...((data || []) as SubscriptionPayment[]))
        if (!data || data.length < 1000) break
      }
      setRows(out)
    })()
    return () => { live = false }
  }, [])

  const gyms = useMemo(() => companies.filter(c => includeTest || !c.is_test), [companies, includeTest])
  const gymName = (id: string) => companies.find(c => c.id === id)?.name || 'Unknown gym'
  const mine = useMemo(() => {
    const ids = new Set(gyms.map(g => g.id))
    return (rows || []).filter(p => ids.has(p.company_id))
  }, [rows, gyms])

  const earned = useMemo(() => earnedByMonth(mine), [mine])
  const cash = useMemo(() => cashByMonth(mine), [mine])
  const months = lastMonths(today, 12).reverse()   // newest first
  const thisMonth = months[0]
  const shown = view === 'earned' ? earned : cash
  const statuses = useMemo(() => gymStatuses(mine, gyms.map(g => g.id), today), [mine, gyms, today])
  const due = statuses.filter(s => s.kind === 'due').sort((a, b) => a.days - b.days)
  const lapsed = statuses.filter(s => s.kind === 'lapsed').sort((a, b) => a.days - b.days)
  const none = statuses.filter(s => s.kind === 'none' && companies.find(c => c.id === s.companyId)?.is_trial === false)

  if (rows === null) return <p className="text-gray-500 text-sm">Loading…</p>
  if (missing) return <p className="text-sm text-gray-400">Payments aren&apos;t set up yet (run db/2026-12-06-subscription-payments.md).</p>

  // Bars: the currency with the most in the last 12 months (other currencies show as text only)
  const totals = new Map<string, number>()
  for (const m of months) for (const e of moneyEntries(shown.get(m))) totals.set(e.currency, (totals.get(e.currency) || 0) + e.amount)
  const barCurrency = [...totals].sort((a, b) => b[1] - a[1])[0]?.[0]
  const barMax = Math.max(1, ...months.map(m => (barCurrency ? shown.get(m)?.[barCurrency as keyof MoneyByCurrency] || 0 : 0)))

  const tile = (label: string, value: string, sub: string, testId: string) => (
    <div className="bg-gray-900 rounded-2xl p-4 border border-gray-800" data-testid={testId}>
      <p className="text-xs text-gray-500 uppercase tracking-wider">{label}</p>
      <p className="text-xl font-bold text-white mt-1">{value}</p>
      <p className="text-xs text-gray-500 mt-0.5">{sub}</p>
    </div>
  )

  return (
    <div className="space-y-6" data-testid="money-tab">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex gap-1 bg-gray-900 p-1 rounded-xl border border-gray-800" role="group" aria-label="View">
          {(['earned', 'cash'] as const).map(v => (
            <button key={v} type="button" aria-pressed={view === v} onClick={() => setView(v)}
              className={`px-4 py-1.5 text-sm rounded-lg ${view === v ? 'bg-orange-500 text-white' : 'text-gray-400 hover:text-white'}`}>
              {v === 'earned' ? 'Earned' : 'Cash in'}
            </button>
          ))}
        </div>
        <label className="flex items-center gap-2 text-xs text-gray-400">
          <input type="checkbox" checked={includeTest} onChange={e => setIncludeTest(e.target.checked)} className="accent-orange-500" />
          Include test accounts
        </label>
      </div>

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        {tile('Earned this month', money(earned.get(thisMonth), '₹0'), 'payments spread over their months', 'money-earned')}
        {tile('Cash in this month', money(cash.get(thisMonth), '₹0'), 'by date paid', 'money-cash')}
        {tile('Monthly run-rate', money(runRate(mine, today), '₹0'), 'gyms paid up today, per month', 'money-run-rate')}
        {tile('Paid in advance', money(paidInAdvance(mine, today), '₹0'), 'received, for later months', 'money-advance')}
      </div>

      <div>
        <h2 className="text-sm font-medium text-gray-400 uppercase tracking-wider mb-3">
          Last 12 months · {view === 'earned' ? 'earned' : 'cash in'}
        </h2>
        <div className="bg-gray-900 rounded-2xl border border-gray-800 divide-y divide-gray-800">
          {months.map(m => {
            const v = shown.get(m)
            const bar = barCurrency ? (v?.[barCurrency as keyof MoneyByCurrency] || 0) / barMax : 0
            const open = openMonth === m
            const gymsInMonth = open ? [...byCompanyForMonth(mine, m)].filter(([, g]) => moneyEntries(view === 'earned' ? g.earned : g.cash).length)
              .sort((a, b) => gymName(a[0]).localeCompare(gymName(b[0]))) : []
            return (
              <div key={m}>
                <button type="button" aria-expanded={open} onClick={() => setOpenMonth(open ? null : m)}
                  title={`${formatDate(`${m}-01`, country, 'monthYear')}: ${money(v, '₹0')}`}
                  className="w-full text-left px-4 py-2.5 flex items-center gap-3 hover:bg-gray-800/50">
                  <span className="text-xs text-gray-400 w-16 shrink-0">{formatDate(`${m}-01`, country, 'monthYear')}</span>
                  <span className="flex-1 h-2 bg-gray-800 rounded-full overflow-hidden" aria-hidden="true">
                    <span className="block h-2 bg-orange-500 rounded-full" style={{ width: `${Math.round(bar * 100)}%` }} />
                  </span>
                  <span className="text-sm text-white shrink-0 text-right min-w-[6rem]">{money(v)}</span>
                  <span className="text-gray-500 text-xs w-3" aria-hidden="true">{open ? '▾' : '▸'}</span>
                </button>
                {open && (
                  <div className="pb-2">
                    {gymsInMonth.length === 0 && <p className="pl-10 pr-4 py-1.5 text-xs text-gray-500">Nothing this month.</p>}
                    {gymsInMonth.map(([id, g]) => (
                      <button key={id} type="button" onClick={() => onOpenCompany(id)}
                        className="w-full pl-10 pr-4 py-1.5 flex items-center gap-3 text-left hover:bg-gray-800/40">
                        <span className="flex-1 min-w-0 text-xs text-gray-200 truncate">{gymName(id)}</span>
                        <span className="text-xs text-white shrink-0">{money(view === 'earned' ? g.earned : g.cash)}</span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )
          })}
        </div>
        <p className="text-xs text-gray-600 mt-2">
          {view === 'earned'
            ? 'Earned: a 3-month payment counts a third in each month it covers; an annual one a twelfth.'
            : 'Cash in: the whole payment in the month it was paid.'}
          {totals.size > 1 ? ` Bars show ${barCurrency} only; other currencies are in the figures.` : ''}
        </p>
      </div>

      <div className="grid md:grid-cols-2 gap-4">
        <div>
          <h2 className="text-sm font-medium text-gray-400 uppercase tracking-wider mb-3">Renewals due · next 30 days</h2>
          <div className="bg-gray-900 rounded-2xl border border-gray-800 divide-y divide-gray-800" data-testid="money-due">
            {due.length === 0 && <p className="px-4 py-3 text-xs text-gray-500">None in the next 30 days.</p>}
            {due.map(s => (
              <button key={s.companyId} type="button" onClick={() => onOpenCompany(s.companyId)}
                className="w-full text-left px-4 py-2.5 flex items-center gap-3 hover:bg-gray-800/50">
                <span className="flex-1 min-w-0">
                  <span className="block text-sm text-white truncate">{gymName(s.companyId)}</span>
                  <span className="block text-xs text-gray-500">
                    paid until {formatDate(s.paidUntil, country, 'medium')} · {s.days === 1 ? 'last day today' : `${s.days} days left`}
                  </span>
                </span>
                {s.last && (
                  <span className="text-xs text-amber-300 shrink-0 text-right">
                    {formatMoney(Number(s.last.amount), s.last.currency)}
                    <span className="block text-gray-500">{durationText(s.last.period_start, s.last.period_end)}</span>
                  </span>
                )}
              </button>
            ))}
          </div>
        </div>
        <div>
          <h2 className="text-sm font-medium text-gray-400 uppercase tracking-wider mb-3">Lapsed · paid period ended</h2>
          <div className="bg-gray-900 rounded-2xl border border-gray-800 divide-y divide-gray-800" data-testid="money-lapsed">
            {lapsed.length === 0 && <p className="px-4 py-3 text-xs text-gray-500">None.</p>}
            {lapsed.map(s => (
              <button key={s.companyId} type="button" onClick={() => onOpenCompany(s.companyId)}
                className="w-full text-left px-4 py-2.5 flex items-center gap-3 hover:bg-gray-800/50">
                <span className="flex-1 min-w-0">
                  <span className="block text-sm text-white truncate">{gymName(s.companyId)}</span>
                  <span className="block text-xs text-gray-500">
                    ended {formatDate(s.paidUntil, country, 'medium')} · {s.days === 1 ? '1 day ago' : `${s.days} days ago`}
                  </span>
                </span>
                {s.last && <span className="text-xs text-red-300 shrink-0">{formatMoney(Number(s.last.amount), s.last.currency)}</span>}
              </button>
            ))}
          </div>
        </div>
      </div>

      {none.length > 0 && (
        <div>
          <h2 className="text-sm font-medium text-gray-400 uppercase tracking-wider mb-3">Paid customers with no payment recorded</h2>
          <div className="bg-gray-900 rounded-2xl border border-gray-800 p-4">
            <p className="text-xs text-gray-500 mb-2">Not on trial, but no payment entered yet. Add their past payments (Edit → CoachBoard payments) so the months above are complete.</p>
            <div className="flex flex-wrap gap-1.5">
              {none.map(s => (
                <button key={s.companyId} type="button" onClick={() => onOpenCompany(s.companyId)}
                  className="text-xs text-gray-300 border border-gray-700 hover:border-gray-500 px-3 py-1.5 rounded-lg">
                  {gymName(s.companyId)}
                </button>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
