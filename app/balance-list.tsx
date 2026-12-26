'use client'

// Balances still to pay (Payments v1, #139): "₹1,500 balance · Jan–Mar". One row per fee period; tapping Paid opens the
// Paid sheet with only that balance. Used by the dojo's Fees to collect card and the gym home's Balances due card.

import { useState } from 'react'
import { type Country } from '@/lib/locale'
import { formatMoneyExact } from '@/lib/currency'
import { type BalanceRow, type FeeStudent } from '@/lib/dojo-home'
import { periodLabel } from '@/lib/payments'

const SHOWN = 3

export default function BalanceList<S extends FeeStudent>({ rows, country, currency, onOpen, onCollect }: {
  rows: BalanceRow<S>[]
  country: Country | null
  currency: string | null
  onOpen: (id: string) => void
  onCollect?: (row: BalanceRow<S>) => void   // missing = this login can't record payments
}) {
  const [all, setAll] = useState(false)
  const shown = all ? rows : rows.slice(0, SHOWN)
  return (
    <>
      <ul className="divide-y divide-gray-800">
        {shown.map(r => (
          <li key={r.balance.period.id} data-testid="balance-row" data-name={r.student.full_name} className="flex items-center gap-3 py-2">
            <button type="button" data-nav onClick={() => onOpen(r.student.id)} className="flex-1 min-w-0 min-h-[44px] text-left">
              <span className="block text-sm text-white truncate">{r.student.full_name}</span>
              <span className="block text-xs text-gray-400 truncate">
                <span className="text-amber-300">{formatMoneyExact(r.balance.due, currency === null ? null : (r.balance.period.currency || currency))} balance</span>
                {' · '}{periodLabel(r.balance.period.start_date, r.balance.period.end_date, country)}
              </span>
            </button>
            {onCollect && (
              <button type="button" data-testid="balance-collect" onClick={() => onCollect(r)} aria-label={`Balance received from ${r.student.full_name}`}
                className="h-11 px-3 flex-shrink-0 rounded-xl border border-gray-700 text-xs font-semibold text-gray-200 hover:bg-gray-800">
                Paid
              </button>
            )}
          </li>
        ))}
      </ul>
      {rows.length > SHOWN && (
        <button type="button" onClick={() => setAll(!all)} className="text-xs text-orange-400 hover:text-orange-300 py-2">
          {all ? 'Show fewer' : `+ ${rows.length - SHOWN} more`}
        </button>
      )}
    </>
  )
}
