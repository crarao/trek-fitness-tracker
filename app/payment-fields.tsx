'use client'

// Paid on, Mode and Reference (Payments v1, #139): the same fields in the Paid sheet and on Add Student / Member.

import { type Country, formatDate } from '@/lib/locale'
import { payModes, type PayMode } from '@/lib/payments'

const LAST_MODE = 'cb-pay-mode'
export const lastMode = (): string | null => { try { return localStorage.getItem(LAST_MODE) } catch { return null } }
export const rememberMode = (mode: string) => { try { if (mode) localStorage.setItem(LAST_MODE, mode) } catch { /* private mode */ } }

export type PaymentFieldsValue = { paidOn: string; mode: PayMode | ''; ref: string }

export default function PaymentFields({ value, onChange, today, country }: {
  value: PaymentFieldsValue
  onChange: (patch: Partial<PaymentFieldsValue>) => void
  today: string               // the company's local date: no later day can be picked
  country: Country | null     // UPI is offered in India only
}) {
  const box = 'mt-1 w-full min-w-0 bg-gray-800 border border-gray-700 rounded-lg px-3 py-2 text-sm text-white outline-none focus:ring-2 focus:ring-orange-500'
  return (
    <div className="space-y-3">
      <div>
        <p className="text-xs text-gray-400">Mode</p>
        <div className="mt-1 flex flex-wrap gap-1.5" role="group" aria-label="Mode">
          {payModes(country).map(m => (
            <button key={m.value} type="button" aria-pressed={value.mode === m.value} data-testid={`pay-mode-${m.value}`}
              onClick={() => onChange({ mode: m.value })}
              className={`min-h-[40px] px-3.5 rounded-full border text-sm transition ${value.mode === m.value ? 'bg-orange-500 border-orange-500 text-white' : 'bg-gray-900 border-gray-700 text-gray-300'}`}>
              {m.label}
            </button>
          ))}
        </div>
      </div>
      <div className="grid grid-cols-2 gap-2">
        <label className="text-xs text-gray-400 min-w-0">Paid on
          <input type="date" value={value.paidOn} max={today} data-testid="pay-date" onChange={e => onChange({ paidOn: e.target.value })} className={box} />
        </label>
        {value.mode !== 'cash' && (
          <label className="text-xs text-gray-400 min-w-0">Reference no. (optional)
            <input type="text" value={value.ref} maxLength={80} autoComplete="off" autoCapitalize="characters" data-testid="pay-ref"
              onChange={e => onChange({ ref: e.target.value })} className={box} />
          </label>
        )}
      </div>
      {value.mode !== 'cash' && (
        <p className="text-xs text-gray-500">The reference helps you match your bank statement. Check your {(country ?? 'IN') === 'IN' ? 'UPI app or bank' : 'bank'} before saving.</p>
      )}
    </div>
  )
}

export function UsedRefWarning({ used, country }: { used: { receipt_no: string; issued_on: string }; country: Country | null }) {
  return (
    <p role="alert" data-testid="pay-ref-used" className="text-sm text-amber-300">
      This reference is already on receipt {used.receipt_no} ({formatDate(used.issued_on, country, 'dayMonth')}). Save anyway?
    </p>
  )
}
