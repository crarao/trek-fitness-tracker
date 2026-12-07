// Owner, partner and sensei / coach photos (7 Dec, DSSKA asked for owner + sensei photos; no member photos).
// The phone shrinks the picture first (a camera photo is several MB): centre square, 320 px, JPEG ≈ 20–40 KB,
// which also drops photo metadata (location). Then /api/staff-photo saves it in the public `branding` bucket
// (<company id>/staff-<profile id>-<time>.jpg) and sets profiles.photo_url. SQL: db/2026-12-07-staff-photos.md.
// Remove only clears photo_url; the file stays (nothing is deleted).

export const PHOTO_SIDE = 320
export const MAX_INPUT_MB = 25
// Server limit for what arrives (the shrunk JPEG is far smaller)
export const MAX_UPLOAD_BYTES = 500 * 1024

// Centre square crop of a w × h picture: the source rectangle to draw
export function squareCrop(w: number, h: number): { sx: number; sy: number; side: number } {
  const side = Math.min(w, h)
  return { sx: Math.round((w - side) / 2), sy: Math.round((h - side) / 2), side }
}

// Initials for the round placeholder: "Grand Master" → "GM", "Ravi" → "R", '' → '?'
export function initials(name: string | null | undefined): string {
  const words = (name || '').trim().split(/\s+/).filter(Boolean)
  if (!words.length) return '?'
  return (words[0][0] + (words.length > 1 ? words[words.length - 1][0] : '')).toUpperCase()
}

async function shrinkPhoto(file: File): Promise<Blob> {
  if (!file.type.startsWith('image/') || file.type === 'image/svg+xml') throw new Error('Pick a photo (JPG, PNG or WebP)')
  if (file.size > MAX_INPUT_MB * 1024 * 1024) throw new Error(`That photo is over ${MAX_INPUT_MB} MB`)
  let bitmap: ImageBitmap
  try {
    // imageOrientation: phone photos taken sideways come out upright
    bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' })
  } catch {
    throw new Error("Couldn't read that photo. Try a JPG or PNG.")
  }
  const { sx, sy, side } = squareCrop(bitmap.width, bitmap.height)
  const out = Math.min(PHOTO_SIDE, side)
  const canvas = document.createElement('canvas')
  canvas.width = out
  canvas.height = out
  canvas.getContext('2d')!.drawImage(bitmap, sx, sy, side, side, 0, 0, out, out)
  bitmap.close()
  const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/jpeg', 0.85))
  if (!blob) throw new Error("Couldn't prepare that photo")
  return blob
}

// Shrink, upload, save on the profile. Returns the new photo link. Throws with a message to show.
export async function uploadStaffPhoto(profileId: string, file: File): Promise<string> {
  const blob = await shrinkPhoto(file)
  const form = new FormData()
  form.append('profileId', profileId)
  form.append('file', blob, 'photo.jpg')
  const res = await fetch('/api/staff-photo', { method: 'POST', body: form })
  const out = await res.json().catch(() => ({ error: 'Network error' }))
  if (!res.ok || !out.url) throw new Error(out.error || 'Upload failed')
  return out.url as string
}

// Clear the photo (photo_url = null). The file is kept.
export async function removeStaffPhoto(profileId: string): Promise<void> {
  const form = new FormData()
  form.append('profileId', profileId)
  form.append('remove', '1')
  const res = await fetch('/api/staff-photo', { method: 'POST', body: form })
  const out = await res.json().catch(() => ({ error: 'Network error' }))
  if (!res.ok) throw new Error(out.error || "Couldn't remove the photo")
}
