// Public coach page (17 Dec): <gym>.getcoachboard.com/coaches/<handle>, no login. Also
// getcoachboard.com/coaches/<handle>?company=<slug> (the dev link has no gym addresses; same as /login?company=).
// Server-rendered with the server key; only public fields (lib/coach-profile-server.ts), never client data.
// noindex for now. Not under /coach (the coach's home, login-only in proxy.ts).
import type { Metadata } from 'next'
import { cache } from 'react'
import { headers } from 'next/headers'
import { notFound } from 'next/navigation'
import { createClient } from '@supabase/supabase-js'
import { tenantSlugFromHost } from '@/lib/tenant'
import { publicProfileByHandle } from '@/lib/coach-profile-server'
import CoachProfileView from '@/app/coach-profile-view'
import { validHandle, coachTitle } from '@/lib/coach-profile'

type Props = {
  params: Promise<{ handle: string }>
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>
}

export const dynamic = 'force-dynamic'

async function load({ params, searchParams }: Props) {
  const [{ handle }, query, h] = await Promise.all([params, searchParams, headers()])
  const fromHost = tenantSlugFromHost(h.get('host'))
  const fromQuery = typeof query.company === 'string' ? query.company : null
  const slug = (fromHost || fromQuery || '').trim().toLowerCase()
  const h2 = (handle || '').toLowerCase()
  if (!slug || !validHandle(h2)) return null
  return loadProfile(slug, h2)
}

// Once per request (the title and the page both need it)
const loadProfile = cache(async (slug: string, handle: string) => {
  const admin = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SECRET_KEY!,
    { auth: { autoRefreshToken: false, persistSession: false } }
  )
  return publicProfileByHandle(admin, slug, handle)
})

export async function generateMetadata(props: Props): Promise<Metadata> {
  const profile = await load(props)
  return {
    title: profile ? `${coachTitle(profile.coach.name)} · ${profile.gym.name}` : 'Coach · CoachBoard',
    description: profile?.tagline || undefined,
    robots: { index: false, follow: false },
  }
}

export default async function CoachPublicPage(props: Props) {
  const profile = await load(props)
  if (!profile) notFound()
  return (
    <main data-testid="page-coach-public" className="min-h-screen bg-gray-50">
      <CoachProfileView profile={profile} />
    </main>
  )
}
