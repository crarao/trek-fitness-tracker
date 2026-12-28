'use client'

// The parent form's link and QR code (ROADMAP #146): make it, copy, WhatsApp (opens WhatsApp, the sender picks the
// chat), QR page to print, open / close, new link. Used by the dojo (/company/parent-form) and by super admin
// (Companies → Edit, ParentFormEditor below): the same one link per dojo. It only changes through /api/parent-form.

import { useEffect, useMemo, useState } from 'react'
import { supabase } from '@/lib/supabase'
import { type Country, normalizeCountry } from '@/lib/locale'
import { joinPath, shareText } from '@/lib/join-form'
import { QUIET, qrMatrix, qrSvgPath } from '@/lib/qr'

export type JoinLink = { id: string; code: string; is_on: boolean; created_at: string }
export type FormCompany = { name?: string | null; country?: string | null; logo_url?: string | null; logo_needs_dark_bg?: boolean | null }

export default function ParentFormLink({ companyId, company, country, link, onLink, onToast, admin = false }: {
  companyId: string
  company: FormCompany
  country: Country
  link: JoinLink | null
  onLink: (link: JoinLink) => void
  onToast: (text: string) => void
  admin?: boolean                 // super admin, for a dojo that isn't theirs
}) {
  const [askNew, setAskNew] = useState(false)
  const [busy, setBusy] = useState(false)
  const [making, setMaking] = useState(false)
  const [error, setError] = useState('')

  const url = link ? `${typeof window === 'undefined' ? '' : window.location.origin}${joinPath(link.code)}` : ''
  const qr = useMemo(() => {
    if (!url) return null
    const m = qrMatrix(url)
    return { size: m.length + 2 * QUIET, path: qrSvgPath(m) }
  }, [url])
  const name = company.name || 'our dojo'

  const change = async (action: 'new' | 'on' | 'off') => {
    if (busy) return
    setBusy(true)
    setError('')
    try {
      const res = await fetch('/api/parent-form', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action, company_id: companyId }) })
      const data = await res.json()
      if (res.ok) {
        const first = !link
        onLink(data.link)
        setAskNew(false)
        onToast(action === 'on' ? 'The form is open' : action === 'off' ? 'The form is closed' : first ? 'Link ready ✓' : 'New link ready ✓')
      } else setError(data.error || "Couldn't save. Please try again")
    } catch { setError("Couldn't save. Check your internet and try again") }
    setBusy(false)
  }
  const copy = async () => {
    try { await navigator.clipboard.writeText(url); onToast('Link copied ✓') }
    catch { setError("Couldn't copy. Press and hold the link to copy it") }
  }
  const poster = async () => {
    setMaking(true)
    setError('')
    try {
      await (await import('@/lib/join-poster')).downloadPoster({ name, logo_url: company.logo_url || null, logo_dark: !!company.logo_needs_dark_bg, url })
    } catch (e) { console.warn('QR page failed:', e); setError("Couldn't make the QR page. Please try again") }
    setMaking(false)
  }

  const plain = 'min-h-[44px] rounded-xl border border-gray-700 text-gray-200 hover:border-gray-500 text-sm font-medium px-3 disabled:opacity-50'

  return (
    <>
      {!link ? (
        <button type="button" onClick={() => change('new')} disabled={busy} data-testid="make-link"
          className="w-full min-h-[48px] rounded-xl bg-orange-500 hover:bg-orange-600 font-semibold disabled:opacity-50">
          {busy ? 'Making the link…' : admin ? 'Make the link' : 'Make my link'}
        </button>
      ) : (
        <div className="bg-gray-900 border border-gray-800 rounded-2xl p-4 space-y-4">
          <div className="flex items-center justify-between gap-3">
            <p className="text-sm font-medium" data-testid="link-state">{link.is_on ? '🟢 Form is open' : '⚪ Form is closed'}</p>
            <button type="button" role="switch" aria-checked={link.is_on} aria-label="Parent form open" disabled={busy}
              onClick={() => change(link.is_on ? 'off' : 'on')} className={plain}>{link.is_on ? 'Close it' : 'Open it'}</button>
          </div>
          {link.is_on ? (
            <>
              <p data-testid="join-link" className="bg-gray-950 border border-gray-800 rounded-lg px-3 py-2.5 text-sm text-gray-200 break-all select-all">{url}</p>
              <div className="grid grid-cols-2 gap-2">
                <button type="button" onClick={copy} className={plain}>Copy link</button>
                <a href={`https://wa.me/?text=${encodeURIComponent(shareText(name, url, country))}`} target="_blank" rel="noopener noreferrer" data-testid="share-whatsapp"
                  className="min-h-[44px] rounded-xl bg-green-600 hover:bg-green-700 text-sm font-semibold px-3 flex items-center justify-center text-center">Share on WhatsApp</a>
              </div>
              {qr && (
                <div className="text-center space-y-3 pt-1">
                  <svg role="img" aria-label="QR code of the parent form" viewBox={`0 0 ${qr.size} ${qr.size}`} shapeRendering="crispEdges" className="w-56 max-w-full mx-auto rounded-xl">
                    <rect width={qr.size} height={qr.size} fill="#fff" />
                    <path d={qr.path} fill="#000" />
                  </svg>
                  <button type="button" onClick={poster} disabled={making} className={`${plain} w-full`}>
                    {making ? 'Making the page…' : 'Download the QR page to print (A4)'}
                  </button>
                </div>
              )}
            </>
          ) : (
            <p className="text-sm text-gray-400">Parents who open the link or scan the QR code see &quot;This form is closed&quot;. Open it again and the same link works.</p>
          )}
          <div className="border-t border-gray-800 pt-3">
            {askNew ? (
              <div className="space-y-3">
                <p className="text-sm text-amber-300">The old link and any QR code you printed will stop working. You will need to print and share again.</p>
                <div className="grid grid-cols-2 gap-2">
                  <button type="button" onClick={() => setAskNew(false)} className={plain}>Keep this link</button>
                  <button type="button" onClick={() => change('new')} disabled={busy}
                    className="min-h-[44px] rounded-xl bg-orange-500 hover:bg-orange-600 text-sm font-semibold px-3 disabled:opacity-50">{busy ? 'Making…' : 'Make a new link'}</button>
                </div>
              </div>
            ) : (
              <button type="button" onClick={() => setAskNew(true)} className="text-sm text-gray-400 underline min-h-[40px]">Getting unwanted forms? Make a new link</button>
            )}
          </div>
        </div>
      )}
      {error && <p role="alert" className="text-sm text-red-400">{error}</p>}
    </>
  )
}

// Super Admin → Companies → Edit (dojos): the dojo's link, made without its login. Saves straight away. The forms
// themselves are checked by the dojo.
export function ParentFormEditor({ companyId, company, onToast }: { companyId: string; company: FormCompany; onToast: (text: string) => void }) {
  const [link, setLink] = useState<JoinLink | null>(null)
  const [state, setState] = useState<'loading' | 'ready' | 'missing' | 'failed'>('loading')
  useEffect(() => {
    let live = true
    ;(async () => {
      const { data, error } = await supabase.from('join_links').select('id, code, is_on, created_at').eq('company_id', companyId).is('replaced_at', null).maybeSingle()
      if (!live) return
      if (error) { setState(error.code === 'PGRST205' || error.code === '42P01' ? 'missing' : 'failed'); return }
      setLink(data as JoinLink | null)
      setState('ready')
    })()
    return () => { live = false }
  }, [companyId])

  if (state !== 'ready') return (
    <p className="text-xs text-gray-500">{state === 'loading' ? 'Loading…' : state === 'missing' ? "The parent form isn't set up in this database yet." : "Couldn't load the parent form. Close this company and open it again."}</p>
  )
  return (
    <div data-testid="admin-parent-form" className="space-y-3 max-w-md">
      <p className="text-xs text-gray-500">For students not on the app yet, new or already training. The dojo checks each form on its own app (⋯ → Parent form) and sets batch, belt and fees.</p>
      <ParentFormLink admin companyId={companyId} company={company} country={normalizeCountry(company.country)} link={link} onLink={setLink} onToast={onToast} />
    </div>
  )
}
