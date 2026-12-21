'use client'

// Set a staff check-in place's location (staff attendance, ROADMAP #137): "Use my current location" while
// standing there, or paste a Google Maps link / "lat, lng", plus the radius. Saves straight to work_places
// (owner / partners with "Manage coaches", super admin: RLS). Used by Staff attendance → Places and by the
// branch editors (Super Admin → Companies → Edit → Branches, the owner's Your branches). Nothing is deleted.

import { useState } from 'react'
import { supabase } from '@/lib/supabase'
import { type WorkPlace, DEFAULT_RADIUS_M, parseLocation, needsResolving } from '@/lib/staff-attendance'

const clampRadius = (v: string) => Math.max(20, Math.min(5000, Number(v) || DEFAULT_RADIUS_M))

export default function PlaceLocationForm({ place, onSaved, hint = 'stand at the place' }: {
  place: Pick<WorkPlace, 'id' | 'radius_m'>
  onSaved: (row: WorkPlace) => void
  hint?: string
}) {
  const [locText, setLocText] = useState('')
  const [radius, setRadius] = useState(String(place.radius_m || DEFAULT_RADIUS_M))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function update(patch: Partial<WorkPlace>) {
    setBusy(true); setError('')
    // .select() so a save blocked by database rules (0 rows, no error) isn't reported as saved
    const { data, error: e } = await supabase.from('work_places').update(patch).eq('id', place.id).select('*')
    setBusy(false)
    if (e || !data?.length) { setError("Couldn't save. Try again."); return }
    onSaved(data[0] as WorkPlace)
  }

  function pickMyLocation() {
    if (!navigator.geolocation) { setError("This phone can't share its location"); return }
    setBusy(true); setError('')
    navigator.geolocation.getCurrentPosition(
      pos => { setBusy(false); update({ lat: pos.coords.latitude, lng: pos.coords.longitude, radius_m: clampRadius(radius) }) },
      () => { setBusy(false); setError('Location not allowed. Allow it in the browser, or paste a Google Maps link.') },
      { enableHighAccuracy: true, timeout: 15_000 },
    )
  }
  async function saveTyped() {
    if (!locText.trim()) { update({ radius_m: clampRadius(radius) }); return }
    let loc = parseLocation(locText)
    if (!loc && needsResolving(locText)) {
      // A share link (maps.app.goo.gl/…) holds no numbers: the server follows it
      setBusy(true); setError('')
      const res = await fetch('/api/resolve-map-link', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ url: locText }) }).catch(() => null)
      const json = res ? await res.json().catch(() => ({})) as { lat?: number; lng?: number; error?: string } : {}
      setBusy(false)
      if (res?.ok && typeof json.lat === 'number' && typeof json.lng === 'number') loc = { lat: json.lat, lng: json.lng }
      else { setError(json.error || "Couldn't open that link. Try again."); return }
    }
    if (!loc) { setError('Paste a Google Maps link or "lat, lng" (e.g. 17.44, 78.35)'); return }
    update({ lat: loc.lat, lng: loc.lng, radius_m: clampRadius(radius) })
  }

  return (
    <div className="space-y-2 border-t border-gray-800 pt-2" data-testid="place-location-form">
      <button type="button" data-testid="place-use-location" disabled={busy} onClick={pickMyLocation}
        className="w-full bg-orange-500 hover:bg-orange-600 text-white text-sm font-semibold py-2 rounded-lg disabled:opacity-50">
        {busy ? 'Working…' : `Use my current location (${hint})`}
      </button>
      <input type="text" placeholder="…or paste a Google Maps link / lat, lng" value={locText} onChange={e => setLocText(e.target.value)}
        className="w-full bg-gray-800 text-white rounded-lg px-3 py-2 text-sm border border-gray-700" />
      <p className="text-[11px] text-gray-500">Not there? In Google Maps, long-press the building to drop a pin, then Share the pin and paste the link here (a shared place name has no exact spot).</p>
      <div className="flex items-center gap-2">
        <label className="text-xs text-gray-400 flex items-center gap-2">Radius
          <input type="number" min={20} max={5000} value={radius} onChange={e => setRadius(e.target.value)}
            className="w-20 bg-gray-800 text-white rounded-lg px-2 py-1.5 text-sm border border-gray-700" /> m
        </label>
        <button type="button" disabled={busy} onClick={saveTyped} className="ml-auto text-sm text-orange-400 hover:text-orange-300">Save</button>
      </div>
      {error && <p className="text-xs text-red-400">{error}</p>}
    </div>
  )
}
