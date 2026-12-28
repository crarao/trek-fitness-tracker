'use client'

// Parent form (ROADMAP #146; owner, or a manager with the members switch; dojos): the link and QR code that new
// students' parents fill in. Copy, WhatsApp (opens WhatsApp, the dojo picks the chat), QR page to print, on / off,
// new link: app/parent-form-link.tsx, shared with Super Admin. At the top: the forms to add or decline
// (waiting-forms.tsx).

import PageNav from '@/app/page-nav'
import { useEffect, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { supabase } from '@/lib/supabase'
import { type Country, normalizeCountry } from '@/lib/locale'
import { isDojo } from '@/lib/labels'
import ParentFormLink, { type JoinLink } from '@/app/parent-form-link'
import WaitingForms from './waiting-forms'

type Company = { name?: string | null; country?: string | null; business_type?: string | null; logo_url?: string | null; logo_needs_dark_bg?: boolean | null; client_limit?: number | null; pt_limit?: number | null; grading_enabled?: boolean | null }

export default function ParentFormPage() {
  const router = useRouter()
  const [state, setState] = useState<'loading' | 'ready' | 'missing' | 'notDojo' | 'failed'>('loading')
  const [company, setCompany] = useState<Company>({})
  const [country, setCountry] = useState<Country>('IN')
  const [link, setLink] = useState<JoinLink | null>(null)
  const [companyId, setCompanyId] = useState('')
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
      const l = await supabase.from('join_links').select('id, code, is_on, created_at').eq('company_id', profile.company_id).is('replaced_at', null).maybeSingle()
      if (!live) return
      const err = l.error
      if (err) { setState(err.code === 'PGRST205' || err.code === '42P01' ? 'missing' : 'failed'); return }
      setLink(l.data as JoinLink | null)
      setCompanyId(profile.company_id)
      setState('ready')
    })()
    return () => { live = false }
  }, [router])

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
              <p className="font-medium text-white">For students not on the app yet</p>
              <p className="mt-1">New students, and students who already train with you but aren&apos;t on the app. Parents fill in the details, and you check them before the student is added.</p>
            </div>

            <WaitingForms companyId={companyId} company={company} country={country} onToast={showToast} />

            <ParentFormLink companyId={companyId} company={company} country={country} link={link} onLink={setLink} onToast={showToast} />

          </div>
        )}
      </div>
    </div>
  )
}
