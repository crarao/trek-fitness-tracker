'use client'

// After a payment is saved: the receipt number, Send on WhatsApp, and the receipt itself (page + PDF). Used by every
// screen that takes a fee (home, person's page, Add form). Wording and recipient: lib/receipts.ts.

import { useEffect } from 'react'
import type { Country } from '@/lib/locale'
import { type ReceiptShare, receiptMessage, receiptPath } from '@/lib/receipts'

export default function ReceiptSheet({ share, title, country, onClose }: {
  share: ReceiptShare
  title: string            // "₹4,500 saved ✓ Aarav"
  country: Country | null
  onClose: () => void
}) {
  const msg = receiptMessage(share, window.location.origin, country)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  const link = 'flex items-center justify-center w-full min-h-[48px] rounded-xl text-sm font-semibold'
  return (
    <div className="fixed inset-0 z-50 bg-black/60 flex items-end justify-center">
      <div role="dialog" aria-modal="true" aria-label="Receipt" data-testid="receipt-sheet"
        className="w-full max-w-lg bg-gray-900 border-t border-gray-700 rounded-t-2xl px-4 pt-5 pb-6 space-y-3 max-h-[90dvh] overflow-y-auto">
        <div role="status">
          <p className="text-base font-semibold text-white">{title}</p>
          <p data-testid="receipt-sheet-no" className="text-sm text-gray-400 mt-1">Receipt {share.receipt_no}</p>
        </div>
        <a href={msg.url} target="_blank" rel="noopener noreferrer" data-testid="receipt-whatsapp" className={`${link} bg-green-600 hover:bg-green-700 text-white`}>
          Send on WhatsApp
        </a>
        <p data-testid="receipt-to" className="text-xs text-gray-400 text-center">
          {msg.hasNumber ? `To ${msg.to || (msg.toParent ? 'the parent' : 'their phone')}${msg.toParent && msg.to ? ' (parent)' : ''}` : 'No WhatsApp number saved: pick the chat in WhatsApp'}
        </p>
        <a href={receiptPath(share.share_token)} target="_blank" rel="noopener noreferrer" data-testid="receipt-view" className={`${link} border border-gray-700 text-gray-200`}>
          View receipt · Download PDF
        </a>
        <button type="button" onClick={onClose} data-testid="receipt-done" className={`${link} text-gray-300`}>Done</button>
      </div>
    </div>
  )
}
