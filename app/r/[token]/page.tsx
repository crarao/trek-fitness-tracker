// Public receipt page (Payments v1, #139): /r/<token>, no login, works on every address. Server-rendered with the
// server key by the random token only (lib/receipt-server.ts). noindex, no phone numbers; a void receipt says VOID.
import type { Metadata } from 'next'
import { cache } from 'react'
import { notFound } from 'next/navigation'
import { createClient } from '@supabase/supabase-js'
import { receiptByToken } from '@/lib/receipt-server'
import ReceiptPage from '@/app/receipt-view'

type Props = { params: Promise<{ token: string }> }

export const dynamic = 'force-dynamic'

// Once per request (the title and the page both need it)
const load = cache((token: string) => receiptByToken(createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SECRET_KEY!,
  { auth: { autoRefreshToken: false, persistSession: false } }
), token))

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const receipt = await load((await params).token)
  return {
    title: receipt ? `Payment receipt · ${receipt.company.name}` : 'Payment receipt · CoachBoard',
    robots: { index: false, follow: false },
    referrer: 'no-referrer', // the address is the key to the receipt
  }
}

export default async function PublicReceiptPage({ params }: Props) {
  const receipt = await load((await params).token)
  if (!receipt) notFound()
  return <ReceiptPage receipt={receipt} />
}
