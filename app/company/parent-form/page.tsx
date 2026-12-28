'use client'

// Parent form (ROADMAP #146; owner, or a manager with the members switch; dojos): the link and QR code that new
// students' parents fill in. Copy, WhatsApp (opens WhatsApp, the dojo picks the chat), QR page to print, on / off,
// new link. The link only changes through /api/parent-form. Below: forms waiting (approving them is step 2).

import PageNav from '@/app/page-nav'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { supabase } from '@/lib/supabase'
import { type Country, normalizeCountry, formatDate, localDateIso } from '@/lib/locale'
import { isDojo } from '@/lib/labels'
import { ageOf, ageText } from '@/lib/member-dates'
import { joinPath, shareText } from '@/lib/join-form'
import { QUIET, qrMatrix, qrSvgPath } from '@/lib/qr'

type Link = { id: string; code: string; is_on: boolean; created_at: string }
type Waiting = { id: string; full_name: string; date_of_birth: string; for_self: boolean; guardian_name: string | null; created_at: string }
type Company = { name?: string | null; country?: string | null; business_type?: string | null; logo_url?: string | null; logo_needs_dark_bg?: boolean | null }

const SHOWN = 50

export default function ParentFormPage() {
  const router = useRouter()
  const [state, setState] = useState<'loading' | 'ready' | 'missing' | 'notDojo' | 'failed'>('loading')
  const [company, setCompany] = useState<Company>({})
  const [country, setCountry] = useState<Country>('IN')
  const [link, setLink] = useState<Link | null>(null)
  const [waiting, setWaiting] = useState<Waiting[]>([])
  const [waitingCount, setWaitingCount] = useState(0)
  const [askNew, setAskNew] = useState(false)
  const [busy, setBusy] = useState(false)
  const [making, setMaking] = useState(false)
  const [error, setError] = useState('')
  const [toast, setToast] = useState('')
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const showToast = (text: string) => {
    if (timer.current) clearTimeout(timer.current)
    setToast(text)
    timer.current = setTimeout(() => setToast(''), 2500)
  }

  useEffect(() => {
    let live = true
    ;(async () => {
      const { data: { session } } = await supabase.auth.getSession()
      if (!session?.user) { router.push('/login'); return }
      const { data: profile } = await supabase
        .from('profiles').select('company_id, companies:company_id(*)').eq('id', session.user.id).single()
      if (!live) return
      if (!profile?.company_id) { router.push('/login'); return }
      const co = (profile as unknown as { companies: Company | null }).companies || {}
      setCompany(co)
      setCountry(normalizeCountry(co.country))
      if (!isDojo(co.business_type)) { setState('notDojo'); return }
      const [l, w] = await Promise.all([
        supabase.from('join_links').select('id, code, is_on, created_at').eq('company_id', profile.company_id).is('replaced_at', null).maybeSingle(),
        supabase.from('join_requests').select('id, full_name, date_of_birth, for_self, guardian_name, created_at', { count: 'exact' })
          .eq('company_id', profile.company_id).eq('status', 'waiting').order('created_at', { ascending: false }).limit(SHOWN),
      ])
      if (!live) return
      const err = l.error || w.error
      if (err) { setState(err.code === 'PGRST205' || err.code === '42P01' ? 'missing' : 'failed'); return }
      setLink(l.data as Link | null)
      setWaiting((w.data || []) as Waiting[])
      setWaitingCount(w.count ?? 0)
      setState('ready')
    })()
    return () => { live = false }
  }, [router])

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
      const res = await fetch('/api/parent-form', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action }) })
      const data = await res.json()
      if (res.ok) {
        const first = !link
        setLink(data.link)
        setAskNew(false)
        showToast(action === 'on' ? 'The form is open' : action === 'off' ? 'The form is closed' : first ? 'Link ready ✓' : 'New link ready ✓')
      } else setError(data.error || "Couldn't save. Please try again")
    } catch { setError("Couldn't save. Check your internet and try again") }
    setBusy(false)
  }
  const copy = async () => {
    try { await navigator.clipboard.writeText(url); showToast('Link copied ✓') }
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
    <div className="min-h-screen bg-gray-950 text-white pb-10">
      <PageNav />
      {toast && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center px-6 pointer-events-none">
          <div role="status" className="min-w-[280px] max-w-sm text-center px-10 py-6 rounded-2xl text-lg font-semibold shadow-2xl bg-green-600">{toast}</div>
        </div>
      )}
      <div className="bg-gray-900 border-b border-gray-800 px-4 sm:px-8 py-4">
        <div className="flex items-center gap-3 min-w-0">
          <button data-nav onClick={() => router.push('/company')}
            className="text-xs text-gray-400 hover:text-white border border-gray-700 hover:border-gray-500 px-3 py-1.5 rounded-lg transition shrink-0">← Back</button>
          <div className="min-w-0">
            <h1 className="text-xl sm:text-2xl font-bold text-white">Parent form</h1>
            {company.name && <p className="text-xs text-gray-500 truncate">{company.name}</p>}
          </div>
        </div>
      </div>

      <div className="px-4 sm:px-8 py-5 max-w-2xl mx-auto space-y-4">
        {state === 'loading' ? (
          <div className="h-64 rounded-2xl bg-gray-900 border border-gray-800 animate-pulse" aria-label="Loading" />
        ) : state !== 'ready' ? (
          <div className="bg-gray-900 border border-gray-800 rounded-2xl p-5 text-sm text-gray-400">
            {state === 'notDojo' ? 'The parent form is for dojos.'
              : state === 'missing' ? "The parent form isn't set up yet. CoachBoard will switch it on for your account."
              : "Couldn't load the parent form. Check your internet and open the page again."}
          </div>
        ) : (
          <div data-testid="page-parent-form" className="space-y-4">
            <div className="bg-gray-900 border border-gray-800 rounded-2xl p-4 text-sm text-gray-300">
              <p className="font-medium text-white">For new students only</p>
              <p className="mt-1">Parents fill in the student&apos;s details, and you check them before the student is added. Students already on the app don&apos;t need this.</p>
            </div>

            {!link ? (
              <button type="button" onClick={() => change('new')} disabled={busy} data-testid="make-link"
                className="w-full min-h-[48px] rounded-xl bg-orange-500 hover:bg-orange-600 font-semibold disabled:opacity-50">
                {busy ? 'Making the link…' : 'Make my link'}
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

            <section data-testid="waiting-forms">
              <h2 className="text-sm font-semibold">Forms waiting ({waitingCount})</h2>
              {waitingCount === 0 ? <p className="mt-1 text-sm text-gray-500">None right now.</p> : (
                <ul className="mt-2 space-y-2">
                  {waiting.map(w => (
                    <li key={w.id} className="bg-gray-900 border border-gray-800 rounded-xl px-4 py-3 flex items-baseline justify-between gap-3">
                      <span className="min-w-0">
                        <span className="block text-sm text-white truncate">{w.full_name}</span>
                        <span className="block text-xs text-gray-500 truncate">{ageText(ageOf(w, localDateIso()))}{w.for_self ? ' · Adult student' : ` · Parent: ${w.guardian_name}`}</span>
                      </span>
                      <span className="text-xs text-gray-500 shrink-0">{formatDate(w.created_at, country, 'dayMonth')}</span>
                    </li>
                  ))}
                </ul>
              )}
              {waitingCount > waiting.length && <p className="mt-2 text-xs text-gray-500">Showing the newest {waiting.length}.</p>}
            </section>
          </div>
        )}
      </div>
    </div>
  )
}
