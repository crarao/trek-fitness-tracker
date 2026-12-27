'use client'

// The receipt on screen (public page /r/<token>). The PDF draws the same content (lib/receipt-pdf.ts): change both.

import { useState } from 'react'
import { formatDate } from '@/lib/locale'
import { formatMoneyExact } from '@/lib/currency'
import { memberWord } from '@/lib/labels'
import { type ReceiptView, modeLabel, receiptPeriodText, totalDue } from '@/lib/receipts'

export default function ReceiptPage({ receipt: r }: { receipt: ReceiptView }) {
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  const { country } = r.company
  const money = (n: number) => formatMoneyExact(n, r.currency)
  const due = totalDue(r)

  const download = async () => {
    setBusy(true)
    setFailed(false)
    try { await (await import('@/lib/receipt-pdf')).downloadReceiptPdf(r) }
    catch (e) { console.warn('Receipt PDF failed:', e); setFailed(true) }
    setBusy(false)
  }

  return (
    <main data-testid="page-receipt" className="min-h-screen bg-gray-100 text-gray-900 px-4 py-6">
      <div className="mx-auto max-w-lg">
        <article className="bg-white rounded-2xl border border-gray-200 p-5 sm:p-7">
          <header className="flex items-start gap-4 pb-5 border-b border-gray-200">
            {r.company.logo_url && (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={r.company.logo_url} alt="" className={`h-14 max-w-[120px] object-contain shrink-0 ${r.company.logo_dark ? 'bg-gray-900 rounded-lg p-1.5' : ''}`} />
            )}
            <div className="min-w-0">
              <p className="text-lg font-bold break-words">{r.company.name}</p>
              {r.company.address && <p data-testid="receipt-address" className="text-sm text-gray-600 whitespace-pre-line break-words">{r.company.address}</p>}
            </div>
          </header>

          {r.voided && (
            <p data-testid="receipt-void" className="mt-5 rounded-lg border-2 border-red-600 text-red-700 text-center py-2">
              <strong className="text-xl tracking-widest">VOID</strong>
              <span className="block text-sm">This receipt was cancelled and is not valid.</span>
            </p>
          )}

          <h1 className="mt-5 text-base font-semibold">Payment receipt</h1>
          <dl className="mt-3 grid grid-cols-[auto_1fr] gap-x-5 gap-y-1.5 text-sm">
            <dt className="text-gray-500">Receipt no.</dt><dd data-testid="receipt-no" className="font-medium break-words">{r.receipt_no}</dd>
            <dt className="text-gray-500">Date</dt><dd className="font-medium">{formatDate(r.issued_on, country, 'medium')}</dd>
            <dt className="text-gray-500">Received from</dt><dd data-testid="receipt-payer" className="font-medium break-words">{r.payer}</dd>
            <dt className="text-gray-500">Paid by</dt><dd className="font-medium">{modeLabel(r.mode)}</dd>
            {r.ref && <><dt className="text-gray-500">Reference no.</dt><dd className="font-medium break-all">{r.ref}</dd></>}
          </dl>

          <table className="mt-5 w-full text-sm">
            <thead>
              <tr className="border-b border-gray-200 text-gray-500">
                <th className="py-2 text-left font-medium">{memberWord(r.company.business_type).one}</th>
                <th className="py-2 text-right font-medium">Amount</th>
              </tr>
            </thead>
            <tbody>
              {r.lines.map((l, i) => (
                <tr key={i} data-testid="receipt-line" className="border-b border-gray-200 align-top">
                  <td className="py-3 pr-3">
                    <span className="font-medium break-words">{l.name}</span>
                    <span className="block text-gray-600">{l.plan} · {receiptPeriodText(l.start, l.end, country)}</span>
                  </td>
                  <td className="py-3 text-right font-medium whitespace-nowrap">{money(l.amount)}</td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr>
                <td className="pt-4 font-semibold">Total received</td>
                <td data-testid="receipt-total" className="pt-4 text-right text-lg font-bold whitespace-nowrap">{money(r.total)}</td>
              </tr>
              {due > 0 && (
                <tr data-testid="receipt-due">
                  <td className="pt-1 text-gray-600">Balance due after this payment</td>
                  <td className="pt-1 text-right font-medium whitespace-nowrap">{money(due)}</td>
                </tr>
              )}
            </tfoot>
          </table>
          <p className="mt-6 text-xs text-gray-500">Payment receipt</p>
        </article>

        <button type="button" onClick={download} disabled={busy} data-testid="receipt-pdf"
          className="mt-4 w-full min-h-[48px] rounded-xl bg-gray-900 text-white text-sm font-semibold disabled:opacity-60">
          {busy ? 'Making the PDF…' : 'Download PDF'}
        </button>
        {failed && <p role="alert" className="mt-2 text-sm text-red-700 text-center">The PDF couldn’t be made. Please try again.</p>}
      </div>
    </main>
  )
}
