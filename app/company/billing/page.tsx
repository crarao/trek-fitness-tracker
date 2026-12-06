'use client'

// CoachBoard plan & payments (owner / partner; gyms, dojos, individual coaches). Read-only.
// What the gym has paid CoachBoard and the period each payment covers, recorded by super admin in
// Super Admin → Companies → Edit → CoachBoard payments (db/2026-12-06-subscription-payments.md,
// rules in lib/subscription-payments.ts). Voided entries are not shown. Before the SQL ran, the page says so.

import PageNav from '@/app/page-nav'
import { useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import { supabase } from '@/lib/supabase'
import { type Country, normalizeCountry, formatDate, daysUntil } from '@/lib/locale'
import { formatMoney, formatMoneyByCurrency, groupByCurrency } from '@/lib/currency'
import {
  type SubscriptionPayment, SUBSCRIPTION_PAYMENT_COLUMNS, methodLabel, durationText, visiblePayments, paidUntil,
} from '@/lib/subscription-payments'

type CompanyRow = {
  name?: string | null; country?: string | null; currency?: string | null
  trial_end?: string | null; is_trial?: boolean | null; is_active?: boolean | null
}

export default function BillingPage() {
  const router = useRouter()
  const [loading, setLoading] = useState(true)
  const [missing, setMissing] = useState(false)
  const [company, setCompany] = useState<CompanyRow | null>(null)
  const [country, setCountry] = useState<Country>('IN')
  const [payments, setPayments] = useState<SubscriptionPayment[]>([])

  useEffect(() => {
    let live = true
    ;(async () => {
      const { data: { session } } = await supabase.auth.getSession()
      const user = session?.user
      if (!user) { router.push('/login'); return }
      const { data: profile } = await supabase
        .from('profiles').select('company_id, companies:company_id(*)').eq('id', user.id).single()
      if (!profile?.company_id) { router.push('/login'); return }
      const co = (profile as unknown as { companies: CompanyRow | null }).companies
      const res = await supabase.from('subscription_payments').select(SUBSCRIPTION_PAYMENT_COLUMNS)
        .eq('company_id', profile.company_id).is('voided_at', null)
      if (!live) return
      setCompany(co)
      setCountry(normalizeCountry(co?.country))
      if (res.error) setMissing(true)
      else setPayments(visiblePayments((res.data || []) as SubscriptionPayment[]))
      setLoading(false)
    })()
    return () => { live = false }
  }, [router])

  const end = company?.trial_end || null
  const days = daysUntil(end)
  const overdue = days !== null && days < 0
  const until = paidUntil(payments)
  const totals = groupByCurrency(payments, p => Number(p.amount), p => p.currency, company?.currency || 'INR')

  return (
    <div className="min-h-screen bg-gray-950 text-white pb-10">
      <PageNav />
      <div className="bg-gray-900 border-b border-gray-800 px-4 sm:px-8 py-4">
        <div className="flex items-center gap-3 min-w-0">
          <button data-nav onClick={() => router.push('/company')}
            className="text-xs text-gray-400 hover:text-white border border-gray-700 hover:border-gray-500 px-3 py-1.5 rounded-lg transition shrink-0">← Back</button>
          <div className="min-w-0">
            <h1 className="text-xl sm:text-2xl font-bold text-white">CoachBoard plan</h1>
            {company?.name && <p className="text-xs text-gray-500 truncate">{company.name}</p>}
          </div>
        </div>
      </div>

      <div className="px-4 sm:px-8 py-5 max-w-2xl mx-auto space-y-4">
        {loading ? (
          <div className="h-64 rounded-2xl bg-gray-900 border border-gray-800 animate-pulse" aria-label="Loading" />
        ) : (
          <div data-testid="page-billing" className="space-y-4">
            {/* Status: same numbers as the dashboard's CoachBoard Plan card */}
            <div className={`bg-gray-900 border rounded-2xl px-5 py-4 flex items-center justify-between gap-3 ${overdue ? 'border-red-900/50' : days !== null && days + 1 <= 20 ? 'border-amber-900/50' : 'border-gray-800'}`}>
              <div className="min-w-0">
                <p className="text-xs text-gray-500 uppercase tracking-wider">{company?.is_trial ? 'Trial' : 'Subscription'}</p>
                <p className="text-sm text-white mt-0.5">
                  {end ? `${overdue ? 'Expired' : 'Valid till'} ${formatDate(end, country, 'medium')}` : 'Active'}
                </p>
                {until && <p className="text-xs text-gray-400 mt-0.5">Paid until {formatDate(until, country, 'medium')}</p>}
              </div>
              {days !== null && (
                <div className="text-right shrink-0">
                  <p className={`text-2xl font-bold ${overdue ? 'text-red-400' : days + 1 <= 20 ? 'text-amber-400' : 'text-green-400'}`}>{overdue ? -days : days + 1}</p>
                  <p className="text-xs text-gray-500">{overdue ? (-days === 1 ? 'day overdue' : 'days overdue') : days === 0 ? 'day left (last day)' : 'days left'}</p>
                </div>
              )}
            </div>

            {missing ? (
              <div className="bg-gray-900 border border-gray-800 rounded-2xl p-5 text-sm text-gray-400">
                Payment history isn&apos;t set up yet. CoachBoard will switch it on for your account.
              </div>
            ) : payments.length === 0 ? (
              <div className="bg-gray-900 border border-gray-800 rounded-2xl p-5 text-sm text-gray-400">
                No payments recorded yet.
              </div>
            ) : (
              <div className="bg-gray-900 border border-gray-800 rounded-2xl p-4 space-y-3">
                <div className="flex justify-between items-baseline gap-3">
                  <p className="text-xs text-gray-500 uppercase tracking-wider">Payments</p>
                  <p className="text-xs text-gray-400">Total {formatMoneyByCurrency(totals, company?.currency || 'INR')}</p>
                </div>
                <ul className="space-y-2">
                  {payments.map(p => (
                    <li key={p.id} data-testid="billing-payment" className="bg-gray-800/50 rounded-xl px-4 py-3">
                      <div className="flex justify-between items-baseline gap-3">
                        <p className="text-base font-semibold text-white">{formatMoney(Number(p.amount), p.currency)}</p>
                        <p className="text-xs text-orange-300 shrink-0">{durationText(p.period_start, p.period_end)}</p>
                      </div>
                      <p className="text-sm text-gray-300 mt-0.5">
                        {formatDate(p.period_start, country, 'medium')} – {formatDate(p.period_end, country, 'medium')}
                      </p>
                      <p className="text-xs text-gray-500 mt-0.5">
                        Paid {formatDate(p.paid_on, country, 'medium')}{p.method ? ` · ${methodLabel(p.method)}` : ''}{p.reference ? ` · Ref ${p.reference}` : ''}
                      </p>
                      {p.note && <p className="text-xs text-gray-400 mt-1">{p.note}</p>}
                    </li>
                  ))}
                </ul>
              </div>
            )}
            <p className="text-xs text-gray-600 text-center">Payments are recorded by CoachBoard. Something not right? Contact CoachBoard.</p>
          </div>
        )}
      </div>
    </div>
  )
}
