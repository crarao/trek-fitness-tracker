'use client'

// Money (Payments v1 PR 5, #139): what was received in a month or a date range, what is still due, and every payment
// with its receipt. Owner, and managers with the money switch (proxy.ts). Read-only: fees are taken with the Paid
// sheet and voided on the person's page. Numbers: lib/money-page.ts, the same helpers as the home page and the report.

import { useCallback, useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import PageNav from '@/app/page-nav'
import ReceiptSheet from '@/app/receipt-sheet'
import { supabase } from '@/lib/supabase'
import { type Country, formatDate, normalizeCountry } from '@/lib/locale'
import { formatMoneyByCurrency, formatMoneyExact } from '@/lib/currency'
import { FEES_OFF_NOTE, feesOn } from '@/lib/features'
import { type StillDue, stillDue } from '@/lib/gym-report'
import { loadFeeBook } from '@/lib/gym-report-load'
import { type GuardianFields } from '@/lib/guardian'
import { loadHolds } from '@/lib/holds'
import { isDojo } from '@/lib/labels'
import { type Range, loadPayments, moneyCsvRows, noReference, peopleOf, periodsOf, rangeProblem, receivedSummary, searchPayments } from '@/lib/money-page'
import { type HistoryReceipt, linePeriod } from '@/lib/payment-history'
import { monthSpan, periodLabel } from '@/lib/payments'
import { modeLabel } from '@/lib/receipts'
import { downloadCsv, localNow, toCsv } from '@/lib/staff-attendance'

type Company = { name?: string | null; country?: string | null; currency?: string | null; business_type?: string | null; fees_enabled?: boolean | null }
type Book = Awaited<ReturnType<typeof loadFeeBook>>
type View = { range: Range; rows: HistoryReceipt[]; due: StillDue; asOf: string; book: Book }

const LIST = 50
const DUE = 5
const card = 'bg-gray-900 border border-gray-800 rounded-2xl p-4'
const label = 'text-xs text-gray-500 uppercase tracking-wider'
const small = 'inline-flex items-center justify-center min-h-[40px] px-3 rounded-lg border border-gray-700 text-xs text-gray-200'

export default function MoneyPage() {
  const router = useRouter()
  const [company, setCompany] = useState<(Company & { id: string }) | null>(null)
  const [today, setToday] = useState('')
  const [back, setBack] = useState(0)                         // months before this one
  const [custom, setCustom] = useState<Range | null>(null)    // null = by month
  const [view, setView] = useState<View | null>(null)
  const [failed, setFailed] = useState(false)
  const [query, setQuery] = useState('')
  const [onlyNoRef, setOnlyNoRef] = useState(false)
  const [shown, setShown] = useState(LIST)
  const [receipt, setReceipt] = useState<HistoryReceipt | null>(null)
  const closeReceipt = useCallback(() => setReceipt(null), [])

  useEffect(() => {
    let live = true
    ;(async () => {
      const { data: { session } } = await supabase.auth.getSession()
      if (!session?.user) { router.push('/login'); return }
      const { data: me } = await supabase.from('profiles').select('company_id, companies:company_id(*)').eq('id', session.user.id).single()
      const co = (me as unknown as { companies: Company | null } | null)?.companies
      if (!me?.company_id || !co) { router.push('/login'); return }
      if (!live) return
      setToday(localNow(normalizeCountry(co.country)).date)
      setCompany({ ...co, id: me.company_id })
    })()
    return () => { live = false }
  }, [router])

  const country: Country | null = company ? normalizeCountry(company.country) : null
  const base = company?.currency || 'INR'
  const fees = feesOn(company)
  const month = today ? monthSpan(today, back) : null
  const range = custom ?? month
  const problem = custom ? rangeProblem(custom) : ''
  const from = range?.from, to = range?.to

  useEffect(() => {
    if (!company || !fees || !from || !to || problem) return
    let live = true
    const asOf = to < today ? to : today
    Promise.all([loadPayments(supabase, company.id, { from, to }), loadFeeBook(supabase, company.id), loadHolds(supabase, company.id, { from: asOf, to: asOf })])
      .then(([rows, book, holds]) => {
        if (!live) return
        if (!rows) { setFailed(true); return }
        setFailed(false)
        setShown(LIST)
        setView({ range: { from, to }, rows, book, asOf, due: stillDue({ asOf, today, ...book, baseCurrency: company.currency || 'INR', holds }) })
      })
      .catch(e => { console.error('Money page read error:', e); if (live) setFailed(true) })
    return () => { live = false }
  }, [company, fees, from, to, problem, today])

  // Never the numbers of another month under this month's name
  const ready = view && view.range.from === from && view.range.to === to && !problem && !failed ? view : null
  const received = ready ? receivedSummary(ready.rows, ready.range, base) : null
  const list = ready ? searchPayments(ready.rows, query, onlyNoRef) : []
  const money = (n: number, currency: string | null) => formatMoneyExact(n, currency || base)
  const totals = (g: { currency: string; amount: number }[]) =>
    g.length ? g.map(x => formatMoneyExact(x.amount, x.currency)).join(' · ') : formatMoneyByCurrency([], base)
  const monthName = month ? `${formatDate(month.from, country, 'monthLong')} ${month.from.slice(0, 4)}` : ''
  const rangeName = custom ? `${formatDate(custom.from, country, 'medium')} – ${formatDate(custom.to, country, 'medium')}` : monthName
  const filtered = !!query.trim() || onlyNoRef
  const person = receipt && ready ? ready.book.clients.find(c => c.id === receipt.lines[0]?.profile_id) as unknown as GuardianFields & { full_name: string } | undefined : undefined

  const download = () => {
    if (!ready) return
    downloadCsv(custom ? `payments-${from}-to-${to}.csv` : `payments-${from!.slice(0, 7)}.csv`, toCsv(moneyCsvRows(list, country, base)))
  }

  return (
    <div className="min-h-screen bg-gray-950 text-white pb-10">
      <PageNav />
      <div className="bg-gray-900 border-b border-gray-800 px-4 sm:px-8 py-4 flex items-center gap-3 min-w-0">
        <button type="button" data-nav onClick={() => router.push('/company')}
          className="text-xs text-gray-400 hover:text-white border border-gray-700 hover:border-gray-500 px-3 py-1.5 rounded-lg transition shrink-0">← Back</button>
        <div className="min-w-0">
          <h1 className="text-xl sm:text-2xl font-bold">Money</h1>
          {company?.name && <p className="text-xs text-gray-500 truncate">{company.name}</p>}
        </div>
      </div>

      <div className="px-4 sm:px-8 py-5 max-w-2xl mx-auto space-y-4">
        {company && !fees ? <p className={`${card} text-sm text-gray-400`}>{FEES_OFF_NOTE}</p> : <>
          {/* Month or dates */}
          <div className="space-y-2">
            {!custom ? (
              <div className="flex items-center gap-2">
                <button type="button" aria-label="Previous month" data-testid="money-prev" onClick={() => setBack(back + 1)} className={`${small} w-11 text-base`}>‹</button>
                <p data-testid="money-month" className="flex-1 text-center text-base font-semibold">{monthName}</p>
                <button type="button" aria-label="Next month" data-testid="money-next" disabled={back === 0} onClick={() => setBack(back - 1)} className={`${small} w-11 text-base disabled:opacity-30`}>›</button>
              </div>
            ) : (
              <div className="grid grid-cols-2 gap-3">
                {(['from', 'to'] as const).map(k => (
                  <label key={k} className="block min-w-0 text-xs text-gray-400">{k === 'from' ? 'From' : 'To'}
                    <input type="date" value={custom[k]} data-testid={`money-${k}`} onChange={e => setCustom({ ...custom, [k]: e.target.value })}
                      className="mt-1 w-full min-w-0 min-h-[44px] bg-gray-800 border border-gray-700 rounded-lg px-3 text-sm text-white" />
                  </label>
                ))}
              </div>
            )}
            <button type="button" data-testid="money-custom" disabled={!month} onClick={() => setCustom(custom ? null : month)} className="block mx-auto text-xs text-orange-400 py-2">
              {custom ? 'Pick a month instead' : 'Pick dates instead'}
            </button>
            {problem && <p role="alert" className="text-sm text-amber-300 text-center">{problem}</p>}
          </div>

          {failed ? <p role="alert" className={`${card} text-sm text-amber-300`}>Payments couldn’t be loaded. Refresh to try again.</p>
            : !ready || !received ? (problem ? null : <div className="h-64 rounded-2xl bg-gray-900 border border-gray-800 animate-pulse" aria-label="Loading" />) : (
            <div data-testid="page-money" className="space-y-4">
              <section className={card}>
                <h2 className={label}>Received</h2>
                <p data-testid="money-received" className="mt-1 text-2xl font-bold text-green-400 break-words">{totals(received.byCurrency)}</p>
                <p data-testid="money-count" className="text-xs text-gray-400">{received.payments} {received.payments === 1 ? 'payment' : 'payments'}</p>
                {received.byMode.length > 0 && (
                  <ul className="mt-3 pt-1 border-t border-gray-800">
                    {received.byMode.map(m => (
                      <li key={m.mode} data-testid={`money-mode-${m.mode}`} className="flex justify-between gap-3 pt-2 text-sm">
                        <span className="text-gray-300">{m.label} <span className="text-gray-500">({m.count})</span></span>
                        <span className="font-medium text-right">{totals(m.byCurrency)}</span>
                      </li>
                    ))}
                  </ul>
                )}
                {isDojo(company?.business_type) && <p className="mt-3 text-xs text-gray-500">Grading exam fees are not included.</p>}
              </section>

              <section className={`${card} space-y-4`}>
                <h2 className={label}>Still due · {ready.asOf === today ? 'today' : `as of ${formatDate(ready.asOf, country, 'medium')}`}</h2>
                <DueList key={`b${ready.asOf}`} testId="money-balances" title="Balances" hint="Fees not fully paid yet" total={totals(ready.due.balanceTotal)}
                  rows={ready.due.balances.map(b => ({ id: b.id, name: b.name, detail: `${periodLabel(b.period.start_date, b.period.end_date, country)} · of ${money(b.price, b.currency)}`, amount: money(b.due, b.currency) }))}
                  onOpen={id => router.push(`/company/client/${id}`)} />
                <DueList key={`e${ready.asOf}`} testId="money-ended" title="Ended, not renewed" hint="At the last amount" total={totals(ready.due.endedTotal)}
                  rows={ready.due.ended.map(o => ({ id: o.id, name: o.name, detail: `Ended ${formatDate(o.endDate, country, 'medium')}`, amount: money(o.amount, o.currency) }))}
                  onOpen={id => router.push(`/company/client/${id}`)} />
              </section>

              <section className={card}>
                <div className="flex items-center justify-between gap-3">
                  <h2 className={label}>Payments · {rangeName}</h2>
                  <button type="button" data-testid="money-csv" onClick={download} disabled={!list.length} className={`${small} shrink-0 disabled:opacity-40`}>Download CSV</button>
                </div>
                <input type="search" value={query} onChange={e => { setQuery(e.target.value); setShown(LIST) }} data-testid="money-search" aria-label="Search payments"
                  placeholder="Search name, reference or receipt" className="mt-3 w-full min-h-[44px] bg-gray-800 border border-gray-700 rounded-lg px-3 text-sm placeholder-gray-500" />
                <button type="button" data-testid="money-no-ref" aria-pressed={onlyNoRef} onClick={() => { setOnlyNoRef(!onlyNoRef); setShown(LIST) }}
                  className={`mt-2 min-h-[36px] px-3 rounded-full border text-xs ${onlyNoRef ? 'bg-orange-500 border-orange-500 text-white' : 'border-gray-700 text-gray-300'}`}>
                  No reference ({ready.rows.filter(noReference).length})
                </button>
                {filtered && <p data-testid="money-found" className="mt-2 text-xs text-gray-400">{list.length} of {ready.rows.length} payments · {totals(receivedSummary(list, ready.range, base).byCurrency)}</p>}
                {!list.length ? <p className="mt-4 text-sm text-gray-500">{filtered ? 'No payments match.' : 'No payments in this period.'}</p> : (
                  <ul className="mt-2 divide-y divide-gray-800">
                    {list.slice(0, shown).map(r => (
                      <li key={r.id} data-testid="money-row" data-receipt={r.receipt_no || ''} className="py-3">
                        <div className="flex items-start justify-between gap-3 text-sm">
                          <p className="min-w-0 font-medium">
                            {peopleOf(r).map((p, i) => <span key={p.id}>{i > 0 && ', '}
                              <button type="button" data-nav onClick={() => router.push(`/company/client/${p.id}`)} className="text-left hover:underline break-words">{p.name}</button></span>)}
                          </p>
                          <span className="font-semibold whitespace-nowrap">{money(Number(r.total), r.currency)}</span>
                        </div>
                        <div className="mt-0.5 flex items-end justify-between gap-3">
                          <div className="min-w-0 text-xs text-gray-400 break-words">
                            <p>{[formatDate(r.issued_on, country, 'medium'), periodsOf(r, country)].filter(Boolean).join(' · ')}</p>
                            <p className="text-gray-500">{r.legacy ? 'Before receipts' : [modeLabel(r.mode), r.mode_ref && `Ref ${r.mode_ref}`, r.receipt_no].filter(Boolean).join(' · ')}</p>
                          </div>
                          {r.share_token && r.receipt_no && <button type="button" data-testid="money-receipt" onClick={() => setReceipt(r)} className={`${small} shrink-0`}>Receipt</button>}
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
                {list.length > shown && <button type="button" onClick={() => setShown(shown + LIST)} className="w-full min-h-[44px] text-sm text-gray-300">Show more ({list.length - shown} left)</button>}
              </section>
            </div>
          )}
        </>}
      </div>

      {receipt?.receipt_no && receipt.share_token && (
        <ReceiptSheet country={country} onClose={closeReceipt}
          title={`${money(Number(receipt.total), receipt.currency)} · ${formatDate(receipt.issued_on, country, 'medium')}`}
          share={{
            receipt_no: receipt.receipt_no, share_token: receipt.share_token, total: Number(receipt.total), currency: receipt.currency || base,
            person: person ?? { full_name: peopleOf(receipt)[0]?.name ?? '' },
            lines: receipt.lines.map(l => ({ name: l.profiles?.full_name || '', period: linePeriod(l, country) })),
          }} />
      )}
    </div>
  )
}

function DueList({ testId, title, hint, total, rows, onOpen }: {
  testId: string
  title: string
  hint: string
  total: string
  rows: { id: string; name: string; detail: string; amount: string }[]
  onOpen: (id: string) => void
}) {
  const [all, setAll] = useState(false)
  return (
    <div data-testid={testId}>
      <div className="flex items-baseline justify-between gap-3 text-sm">
        <h3 className="font-semibold">{title} <span className="text-gray-500 font-normal">({rows.length})</span></h3>
        <span data-testid={`${testId}-total`} className="font-semibold text-right">{total}</span>
      </div>
      <p className="text-xs text-gray-500">{hint}</p>
      {rows.length > 0 && (
        <ul className="mt-1 divide-y divide-gray-800">
          {(all ? rows : rows.slice(0, DUE)).map((r, i) => (
            <li key={`${r.id}:${i}`}>
              <button type="button" data-nav data-testid={`${testId}-row`} onClick={() => onOpen(r.id)} className="w-full min-h-[44px] py-2 flex items-center justify-between gap-3 text-left text-sm">
                <span className="min-w-0 break-words">{r.name}<span className="block text-xs text-gray-500">{r.detail}</span></span>
                <span className="whitespace-nowrap">{r.amount}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {rows.length > DUE && !all && <button type="button" onClick={() => setAll(true)} className="w-full min-h-[44px] text-sm text-gray-300">Show all {rows.length}</button>}
    </div>
  )
}
