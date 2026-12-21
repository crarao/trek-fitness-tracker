// Follow a Google Maps share link ("https://maps.app.goo.gl/…") to its coordinates, for Set location on a
// staff check-in place (staff attendance, ROADMAP #137). Share links hold no numbers; the browser can't follow
// them (Google doesn't allow it from another site), so the server does. Owner / partners / super admin only.
// Only Google Maps hosts are fetched (mapLinkUrl), every redirect is checked again, at most 5 hops. Only the
// addresses are read, never the page: a named place's page holds the viewer's area, not the place. Reads only.

import { NextResponse } from 'next/server'
import { getCaller, STAFF } from '@/lib/auth-server'
import { mapLinkUrl, parseLocation } from '@/lib/staff-attendance'

const NOT_FOUND = "That link is for a place, not an exact spot. In Google Maps, long-press the building to drop a pin, then Share that pin (or copy the numbers shown, e.g. 17.44, 78.35)."

export async function POST(req: Request) {
  const { error } = await getCaller(STAFF)
  if (error) return error
  const body = await req.json().catch(() => ({})) as { url?: unknown }
  let url = mapLinkUrl(typeof body.url === 'string' ? body.url : '')
  if (!url) return NextResponse.json({ error: 'Paste a Google Maps link' }, { status: 400 })

  const headers = { 'User-Agent': 'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120 Mobile Safari/537.36', 'Accept-Language': 'en' }
  try {
    for (let hop = 0; hop < 6; hop++) {
      const found = parseLocation(decodeURIComponent(url.toString()))
      if (found) return NextResponse.json(found)
      const res = await fetch(url, { method: 'HEAD', redirect: 'manual', headers, signal: AbortSignal.timeout(8000), cache: 'no-store' })
      const next = res.headers.get('location')
      if (res.status >= 300 && res.status < 400 && next) {
        const u = mapLinkUrl(new URL(next, url).toString())
        if (!u) return NextResponse.json({ error: NOT_FOUND }, { status: 422 })
        url = u
        continue
      }
      break
    }
  } catch (e) {
    console.error('resolve-map-link', e)
  }
  return NextResponse.json({ error: NOT_FOUND }, { status: 422 })
}
