'use client'

// A coach's profile, read-only, for the owner / partners (17 Dec; Coaches → Profile). The coach owns it and edits
// it from their own login (app/coach/profile). Reads /api/coach-profile?coach=<id> (owner / partners with the
// coaches switch, same gym). proxy.ts: /company = owner + partner.
import { use, useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import PageNav from '@/app/page-nav'
import CoachProfileView from '@/app/coach-profile-view'
import { type PublicCoachProfile } from '@/lib/coach-profile'

export default function CoachProfileReadOnly({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params)
  const router = useRouter()
  const [state, setState] = useState<{ profile: PublicCoachProfile | null } | { error: string } | null>(null)

  useEffect(() => {
    fetch(`/api/coach-profile?coach=${encodeURIComponent(id)}`)
      .then(async r => {
        const j = await r.json().catch(() => ({}))
        setState(r.ok ? { profile: j.profile ?? null } : { error: j.error || "Couldn't load this profile." })
      })
      .catch(() => setState({ error: "Couldn't load this profile. Check your connection." }))
  }, [id])

  return (
    <div className="min-h-screen bg-gray-950 text-white">
      <PageNav />
      <div className="max-w-2xl mx-auto px-4 py-4">
        <button type="button" data-nav onClick={() => router.push('/company')} className="text-xs text-gray-400 hover:text-white">← Back</button>
        {state === null ? (
          <div className="h-40 bg-gray-900 rounded-2xl animate-pulse mt-3" />
        ) : 'error' in state ? (
          <p className="text-sm text-amber-400 mt-3">{state.error}</p>
        ) : !state.profile ? (
          <p data-testid="page-coach-profile-owner" className="text-sm text-gray-400 bg-gray-900 border border-gray-800 rounded-2xl px-4 py-3 mt-3">
            This coach hasn&apos;t filled in their profile yet. They do it from their own login: My profile.
          </p>
        ) : (
          <div data-testid="page-coach-profile-owner" className="mt-3 space-y-2">
            <p className="text-xs text-gray-500">Read only: the coach edits their own profile. This is how the public sees it.</p>
            <div className="rounded-2xl overflow-hidden">
              <CoachProfileView profile={state.profile} preview />
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
