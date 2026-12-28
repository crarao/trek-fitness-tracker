'use client'

// Settings → Receipts (owner only, #139): the start of the receipt number and the address printed on receipts.
// The database lets the owner change just these two (protect_company_columns) and locks the prefix once this
// year has a receipt. Not shown until the columns exist.

import { useEffect, useState } from 'react'
import { supabase } from '@/lib/supabase'
import { type Country, normalizeCountry } from '@/lib/locale'
import { localNow } from '@/lib/staff-attendance'
import { ADDRESS_MAX, cleanPrefix, defaultPrefix, prefixProblem, receiptYear } from '@/lib/receipts'

export default function ReceiptSettings({ companyId, country }: { companyId: string; country: Country | null }) {
  const year = receiptYear(country, localNow(normalizeCountry(country)).date)
  const [loaded, setLoaded] = useState<{ fallback: string; locked: string | null } | null>(null)
  const [prefix, setPrefix] = useState('')
  const [address, setAddress] = useState('')
  const [saving, setSaving] = useState(false)
  const [note, setNote] = useState<{ text: string; ok: boolean } | null>(null)

  useEffect(() => {
    let live = true
    ;(async () => {
      const [co, last] = await Promise.all([
        supabase.from('companies').select('name, slug, receipt_prefix, receipt_address').eq('id', companyId).maybeSingle(),
        supabase.from('fee_receipts').select('receipt_no').eq('company_id', companyId).eq('period', year).not('receipt_no', 'is', null).limit(1),
      ])
      if (!live || co.error || last.error || !co.data) return
      setPrefix(co.data.receipt_prefix || '')
      setAddress(co.data.receipt_address || '')
      setLoaded({ fallback: defaultPrefix(co.data.slug, co.data.name), locked: last.data[0]?.receipt_no?.split('/')[0] ?? null })
    })()
    return () => { live = false }
  }, [companyId, year])

  // "Saved ✓" goes by itself; a problem stays until something is changed
  useEffect(() => {
    if (!note?.ok) return
    const t = setTimeout(() => setNote(null), 4000)
    return () => clearTimeout(t)
  }, [note])

  if (!loaded) return null
  const clean = cleanPrefix(prefix)

  const save = async () => {
    const problem = loaded.locked ? '' : prefixProblem(clean)
    if (problem) { setNote({ text: problem, ok: false }); return }
    setSaving(true)
    const { data, error } = await supabase.from('companies')
      .update({ receipt_address: address.trim() || null, ...(loaded.locked ? {} : { receipt_prefix: clean || null }) })
      .eq('id', companyId).select('id')
    setSaving(false)
    setNote(error || !data?.length ? { text: error?.message || 'Not saved. Please try again.', ok: false } : { text: 'Saved ✓', ok: true })
  }

  const input = 'mt-1 w-full bg-gray-800 text-white rounded-lg px-4 py-2.5 outline-none focus:ring-2 focus:ring-white border border-gray-700 text-sm placeholder-gray-600 disabled:opacity-60'
  return (
    <div data-testid="receipt-settings">
      <p className="text-xs text-gray-500 uppercase tracking-wider mb-2">Receipts</p>
      <label className="block text-xs text-gray-400">Receipt number starts with
        <input type="text" value={loaded.locked ?? prefix} disabled={!!loaded.locked} placeholder={loaded.fallback} maxLength={14} autoCapitalize="characters"
          data-testid="receipt-prefix" onChange={e => { setPrefix(e.target.value); setNote(null) }} className={input} />
      </label>
      <p data-testid="receipt-prefix-hint" className="text-xs text-gray-500 mt-1 mb-3">
        {loaded.locked ? `Fixed for ${year}, because receipts have been given. It can be changed when the next year’s numbers start.`
          : `Receipts will read ${clean || loaded.fallback}/${year}/0001. This is fixed after the first receipt of the year.`}
      </p>
      <label className="block text-xs text-gray-400">Address on receipts
        <textarea value={address} rows={3} maxLength={ADDRESS_MAX} data-testid="receipt-address-input"
          onChange={e => { setAddress(e.target.value); setNote(null) }} className={input} />
      </label>
      {note && <p role="status" className={`text-sm mt-2 ${note.ok ? 'text-green-400' : 'text-red-400'}`}>{note.text}</p>}
      <button type="button" onClick={save} disabled={saving} data-testid="receipt-settings-save"
        className="w-full bg-white hover:bg-gray-100 text-gray-900 font-semibold py-2.5 rounded-lg transition text-sm mt-3 disabled:opacity-60">
        {saving ? 'Saving…' : 'Save receipt settings'}
      </button>
    </div>
  )
}
