'use client'

// Coach profile edit screen (17 Dec, coach login only: proxy.ts /coach). The coach owns their profile; owners
// and partners only see it (Coaches → Profile). Saves through /api/coach-profile; the numbers are read-only,
// each with a show / hide switch, and show on the public page only past their floor (lib/coach-profile.ts).
import { useEffect, useMemo, useState } from 'react'
import { useRouter } from 'next/navigation'
import PageNav from '@/app/page-nav'
import { PhotoPicker } from '@/app/staff-photo'
import CoachProfileView from '@/app/coach-profile-view'
import {
  COACH_CATEGORIES, MAX_CATEGORIES, TAGLINE_MAX, BIO_MAX, STAT_KEYS, STAT_LABELS, EMPTY_PROFILE,
  type CoachProfileFields, type CoachStats, type PublicCoachProfile,
  toggleCategory, pickedText, passesFloor, floorNote, toggleKey, shownStats, cleanProfile,
  certificationsFromText, cleanInstagram, profileAddress, previewPath,
} from '@/lib/coach-profile'

type Mine = {
  id: string
  row: CoachProfileFields & { handle: string | null }
  stats: CoachStats
  name: string
  photo_url: string | null
  photosOn: boolean
  slug: string | null
  gym: PublicCoachProfile['gym']
}

const input = 'w-full bg-gray-800 text-white rounded-xl px-4 py-2.5 outline-none focus:ring-2 focus:ring-orange-500 border border-gray-700 text-sm placeholder-gray-500'
const label = 'text-xs text-gray-400 uppercase tracking-wider'

export default function CoachProfileEditPage() {
  const router = useRouter()
  const [mine, setMine] = useState<Mine | null>(null)
  const [problem, setProblem] = useState('')
  const [form, setForm] = useState<CoachProfileFields>(EMPTY_PROFILE)
  const [certText, setCertText] = useState('')
  const [handle, setHandle] = useState<string | null>(null)
  const [photo, setPhoto] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [message, setMessage] = useState<{ text: string; ok: boolean } | null>(null)
  const [showPreview, setShowPreview] = useState(false)

  useEffect(() => {
    fetch('/api/coach-profile').then(async r => {
      const j = await r.json().catch(() => ({}))
      if (!r.ok || !j.mine) { setProblem(j.error || "Couldn't load your profile. Refresh to try again."); return }
      const m = j.mine as Mine
      setMine(m)
      const { handle: h, ...fields } = m.row
      setForm({ ...EMPTY_PROFILE, ...fields, categories: fields.categories || [], certifications: fields.certifications || [] })
      setCertText((fields.certifications || []).join('\n'))
      setHandle(h)
      setPhoto(m.photo_url)
    }).catch(() => setProblem("Couldn't load your profile. Refresh to try again."))
  }, [])

  const set = (patch: Partial<CoachProfileFields>) => { setForm(f => ({ ...f, ...patch })); setMessage(null) }
  const fields = useMemo(() => ({ ...form, certifications: certificationsFromText(certText) }), [form, certText])

  // Preview from what's typed (before saving), with the real numbers
  const preview: PublicCoachProfile | null = mine && {
    gym: mine.gym,
    coach: { name: mine.name, photo_url: mine.photosOn ? photo : null },
    handle: handle || '',
    tagline: fields.tagline?.trim() || null,
    categories: fields.categories,
    years_coaching: fields.years_coaching,
    languages: fields.languages?.trim() || null,
    bio: fields.bio?.trim() || null,
    certifications: fields.certifications,
    instagram: cleanInstagram(fields.instagram),
    stats: shownStats(mine.stats, fields),
    address: profileAddress(mine.slug, handle),
  }

  const save = async () => {
    const { value, problem: p } = cleanProfile(fields as unknown as Record<string, unknown>)
    if (p) { setMessage({ text: p, ok: false }); return }
    setSaving(true); setMessage(null)
    try {
      const r = await fetch('/api/coach-profile', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(value) })
      const j = await r.json().catch(() => ({}))
      if (!r.ok) setMessage({ text: j.error || "Couldn't save. Try again.", ok: false })
      else { setHandle(j.handle); setMessage({ text: '✓ Profile saved', ok: true }) }
    } catch {
      setMessage({ text: "Couldn't save. Check your connection and try again.", ok: false })
    }
    setSaving(false)
  }

  if (showPreview && preview) {
    return (
      <div className="min-h-screen bg-gray-50">
        <div className="sticky top-0 z-10 bg-gray-950 text-white px-4 py-2.5 text-sm">
          <div className="max-w-md mx-auto flex items-center justify-between gap-3">
          <button type="button" onClick={() => { setShowPreview(false); window.scrollTo(0, 0) }} className="text-gray-300 hover:text-white">← Back to editing</button>
          {handle && mine?.slug && (
            <a href={previewPath(mine.slug, handle)} target="_blank" rel="noopener noreferrer" data-testid="open-public-page" className="text-orange-400 hover:text-orange-300">
              Open public page ↗
            </a>
          )}
          </div>
        </div>
        <p className="max-w-md mx-auto px-4 pt-3 text-xs text-gray-500">Preview{handle ? '' : ' (not saved yet)'}: this is how people see your page.</p>
        <CoachProfileView profile={preview} preview />
      </div>
    )
  }

  return (
    <div data-testid={mine ? 'page-coach-profile' : undefined} className="min-h-screen bg-gray-950 text-white">
      <PageNav />
      <div className="max-w-2xl mx-auto px-4 py-5 space-y-5 pb-28">
        <div>
          <button type="button" data-nav onClick={() => router.push('/coach')} className="text-xs text-gray-400 hover:text-white">← Back</button>
          <h1 className="text-xl font-bold mt-2">My profile</h1>
          <p className="text-sm text-gray-400 mt-1">Your own page to share with people who might train with you. Client names never show on it.</p>
          {mine && handle && profileAddress(mine.slug, handle) && (
            <p className="text-xs text-gray-500 mt-2">Your page: <span className="text-gray-300">{profileAddress(mine.slug, handle)}</span></p>
          )}
        </div>

        {problem && <p className="text-sm text-red-300 bg-red-950 border border-red-900 rounded-xl px-4 py-3">{problem}</p>}
        {!mine && !problem && <div className="h-40 bg-gray-900 rounded-2xl animate-pulse" />}

        {mine && (
          <>
            <section className="bg-gray-900 border border-gray-800 rounded-2xl p-4 space-y-4">
              <div className="space-y-2">
                <p className={label}>Photo</p>
                {mine.photosOn
                  ? <PhotoPicker profileId={mine.id} url={photo} name={mine.name} onChange={setPhoto} testId="profile-photo" />
                  : <p className="text-sm text-gray-500">Photos are off for this gym. Ask the owner to ask CoachBoard to turn on staff photos.</p>}
              </div>
              <div>
                <p className={label}>Name</p>
                <p className="text-sm text-white mt-1">Coach {mine.name}</p>
              </div>
              <div className="space-y-1">
                <label htmlFor="cp-tagline" className={label}>Tagline</label>
                <input id="cp-tagline" data-testid="cp-tagline" maxLength={TAGLINE_MAX} className={input}
                  placeholder="Strength coach for busy professionals" value={form.tagline || ''} onChange={e => set({ tagline: e.target.value })} />
                <p className="text-[11px] text-gray-500 text-right">{(form.tagline || '').length} / {TAGLINE_MAX}</p>
              </div>
            </section>

            <section className="bg-gray-900 border border-gray-800 rounded-2xl p-4 space-y-3">
              <div className="flex items-baseline justify-between">
                <p className={label}>What you coach</p>
                <p data-testid="cp-picked" className={`text-xs ${form.categories.length >= MAX_CATEGORIES ? 'text-orange-400' : 'text-gray-500'}`}>{pickedText(form.categories.length)}</p>
              </div>
              <div className="flex flex-wrap gap-2">
                {COACH_CATEGORIES.map(c => {
                  const on = form.categories.includes(c)
                  return (
                    <button key={c} type="button" aria-pressed={on} data-testid="cp-category" onClick={() => set({ categories: toggleCategory(form.categories, c) })}
                      className={`text-xs px-3 py-1.5 rounded-full border transition ${on ? 'bg-orange-500 border-orange-500 text-white' : 'bg-gray-800 border-gray-700 text-gray-300 hover:border-gray-500'}`}>
                      {c}
                    </button>
                  )
                })}
              </div>
            </section>

            <section className="bg-gray-900 border border-gray-800 rounded-2xl p-4 space-y-4">
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label htmlFor="cp-years" className={label}>Years coaching</label>
                  <input id="cp-years" type="number" inputMode="numeric" min={0} max={60} className={input} placeholder="5"
                    value={form.years_coaching ?? ''} onChange={e => set({ years_coaching: e.target.value === '' ? null : Number(e.target.value) })} />
                </div>
                <div className="space-y-1">
                  <label htmlFor="cp-lang" className={label}>Languages</label>
                  <input id="cp-lang" className={input} placeholder="English, Hindi, Telugu"
                    value={form.languages || ''} onChange={e => set({ languages: e.target.value })} />
                </div>
              </div>
              <div className="space-y-1">
                <label htmlFor="cp-bio" className={label}>About</label>
                <textarea id="cp-bio" rows={5} maxLength={BIO_MAX} className={input}
                  placeholder="How you coach, who you love working with, what clients can expect."
                  value={form.bio || ''} onChange={e => set({ bio: e.target.value })} />
                <p className="text-[11px] text-gray-500 text-right">{(form.bio || '').length} / {BIO_MAX}</p>
              </div>
              <div className="space-y-1">
                <label htmlFor="cp-certs" className={label}>Certifications <span className="normal-case text-gray-600">(one per line)</span></label>
                <textarea id="cp-certs" rows={3} className={input} placeholder={'ACE Certified Personal Trainer\nCPR / First aid'}
                  value={certText} onChange={e => { setCertText(e.target.value); setMessage(null) }} />
              </div>
              <div className="space-y-1">
                <label htmlFor="cp-ig" className={label}>Instagram <span className="normal-case text-gray-600">(optional)</span></label>
                <input id="cp-ig" className={input} placeholder="@yourhandle" autoCapitalize="none"
                  value={form.instagram || ''} onChange={e => set({ instagram: e.target.value })} />
              </div>
            </section>

            {/* Coaching record: read-only numbers, a switch each */}
            <section data-testid="cp-record" className="bg-gray-900 border border-gray-800 rounded-2xl p-4 space-y-3">
              <div>
                <p className={label}>Coaching record</p>
                <p className="text-xs text-gray-500 mt-1">Counted from the sessions you log in CoachBoard. You choose which show.</p>
              </div>
              {STAT_KEYS.map(k => {
                const value = mine.stats[k]
                const key = toggleKey(k)
                const on = form[key]
                const above = passesFloor(k, value)
                return (
                  <div key={k} data-testid={`cp-stat-${k}`} className="flex items-center justify-between gap-3 border-t border-gray-800 pt-3 first-of-type:border-0">
                    <div className="min-w-0">
                      <p className="text-sm text-white"><span className="font-semibold">{value.toLocaleString('en-US')}</span> <span className="text-gray-400">{STAT_LABELS[k].toLowerCase()}</span></p>
                      <p className={`text-[11px] ${above ? (on ? 'text-green-400' : 'text-gray-500') : 'text-amber-400'}`}>
                        {!above ? floorNote(k) : on ? 'Shows on your page' : 'Hidden'}
                      </p>
                    </div>
                    <button type="button" role="switch" aria-checked={on} aria-label={`Show ${STAT_LABELS[k].toLowerCase()}`}
                      onClick={() => set({ [key]: !on } as Partial<CoachProfileFields>)}
                      className={`relative w-11 h-6 rounded-full transition shrink-0 ${on ? 'bg-orange-500' : 'bg-gray-700'}`}>
                      <span className={`absolute top-0.5 left-0.5 w-5 h-5 rounded-full bg-white transition ${on ? 'translate-x-5' : ''}`} />
                    </button>
                  </div>
                )
              })}
            </section>
          </>
        )}
      </div>

      {mine && (
        <div className="fixed bottom-0 inset-x-0 bg-gray-950/95 border-t border-gray-800 px-4 py-3">
          <div className="max-w-2xl mx-auto space-y-2">
            {message && <p data-testid="cp-message" className={`text-sm text-center ${message.ok ? 'text-green-400' : 'text-red-400'}`}>{message.text}</p>}
            <div className="flex gap-2">
              <button type="button" data-testid="cp-preview" onClick={() => { setShowPreview(true); window.scrollTo(0, 0) }}
                className="flex-1 border border-gray-700 hover:border-gray-500 text-white font-semibold py-2.5 rounded-xl text-sm transition">
                Preview
              </button>
              <button type="button" data-testid="cp-save" onClick={save} disabled={saving}
                className="flex-1 bg-orange-500 hover:bg-orange-600 text-white font-semibold py-2.5 rounded-xl text-sm transition disabled:opacity-50">
                {saving ? 'Saving…' : 'Save'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
