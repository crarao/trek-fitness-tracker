// Parent form (ROADMAP #146): /join/<code>, no login, works on every address (public in proxy.ts).
// Server-rendered with the server key; only the dojo's name, logo, branches, batches and belts (lib/join-server.ts).
import type { Metadata } from 'next'
import { cache } from 'react'
import { createClient } from '@supabase/supabase-js'
import { joinPageByCode } from '@/lib/join-server'
import JoinForm from './join-form'

type Props = { params: Promise<{ code: string }> }

export const dynamic = 'force-dynamic'

// Once per request (the title and the page both need it)
const load = cache((code: string) => joinPageByCode(createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SECRET_KEY!,
  { auth: { autoRefreshToken: false, persistSession: false } }
), code))

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const page = await load((await params).code)
  return {
    title: page ? `Student details · ${page.dojo.name}` : 'Student details form · CoachBoard',
    robots: { index: false, follow: false },
  }
}

export default async function JoinPage({ params }: Props) {
  const { code } = await params
  const page = await load(code)
  if (!page) {
    return (
      <main data-testid="page-join-closed" className="min-h-screen bg-gray-50 flex items-center justify-center px-6 text-center">
        <div>
          <h1 className="text-lg font-semibold text-gray-900">This form is closed</h1>
          <p className="mt-2 text-sm text-gray-600">This link no longer works. Ask the dojo for the new one.</p>
        </div>
      </main>
    )
  }
  return <JoinForm code={code} dojo={page.dojo} branches={page.branches} batches={page.batches} belts={page.belts} />
}
