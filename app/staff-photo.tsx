'use client'
// Owner / partner / sensei photo: the round picture (StaffAvatar) and the change / remove control (PhotoPicker).
// Shared by the dashboard (Settings → Your photo, Senseis list), the dojo home header and the sensei home.
// Rules and upload: lib/staff-photo.ts → /api/staff-photo. No member photos.
import { useRef, useState } from 'react'
import { initials, removeStaffPhoto, uploadStaffPhoto } from '@/lib/staff-photo'

const SIZES = { sm: 'w-8 h-8 text-xs', md: 'w-10 h-10 sm:w-12 sm:h-12 text-sm', lg: 'w-16 h-16 text-lg' } as const

export function StaffAvatar({ url, name, size = 'md' }: { url: string | null | undefined; name: string; size?: keyof typeof SIZES }) {
  return url ? (
    // eslint-disable-next-line @next/next/no-img-element
    <img src={url} alt={name} className={`${SIZES[size]} rounded-full object-cover border border-gray-700 shrink-0`} />
  ) : (
    <div className={`${SIZES[size]} rounded-full bg-gray-800 border border-gray-700 text-gray-300 font-semibold flex items-center justify-center shrink-0`} aria-hidden="true">
      {initials(name)}
    </div>
  )
}

// "Add photo" / "Change photo" (+ "Remove"): opens the phone's camera or gallery, shrinks, saves straight away
export function PhotoPicker({ profileId, url, name, onChange, testId }: {
  profileId: string
  url: string | null | undefined
  name: string
  onChange: (url: string | null) => void
  testId?: string
}) {
  const input = useRef<HTMLInputElement>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const pick = async (file: File | undefined) => {
    if (!file) return
    setBusy(true); setError('')
    try {
      onChange(await uploadStaffPhoto(profileId, file))
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Upload failed')
    }
    setBusy(false)
    if (input.current) input.current.value = ''
  }

  const remove = async () => {
    setBusy(true); setError('')
    try {
      await removeStaffPhoto(profileId)
      onChange(null)
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't remove the photo")
    }
    setBusy(false)
  }

  return (
    <div className="flex items-center gap-3" data-testid={testId}>
      <StaffAvatar url={url} name={name} size="lg" />
      <div className="space-y-1">
        <div className="flex items-center gap-3">
          <button type="button" disabled={busy} onClick={() => input.current?.click()}
            className="text-sm text-orange-400 hover:text-orange-300 disabled:opacity-50">
            {busy ? 'Saving…' : url ? 'Change photo' : 'Add photo'}
          </button>
          {url && !busy && (
            <button type="button" onClick={remove} className="text-sm text-gray-400 hover:text-white">Remove</button>
          )}
        </div>
        {error && <p className="text-xs text-red-400" role="alert">{error}</p>}
      </div>
      <input ref={input} type="file" accept="image/*" className="hidden" aria-label={`Photo of ${name}`}
        onChange={e => pick(e.target.files?.[0])} />
    </div>
  )
}
