// Coach profile as the public sees it (17 Dec): the public page (app/coaches/[handle], server-rendered),
// the coach's Preview and the owner's read-only view. No hooks, so it renders on the server and in the browser.
// White cards, orange accent: the same look as the progress report. Never shows client names or client data.
import { type PublicCoachProfile, instagramUrl, trialLink, coachTitle, nameWithoutCoach } from '@/lib/coach-profile'
import { initials } from '@/lib/staff-photo'

export function GymLogo({ url, name, dark, size = 40 }: { url: string | null; name: string; dark: boolean; size?: number }) {
  if (!url) {
    return (
      <div className="rounded-xl bg-orange-500 text-white font-bold flex items-center justify-center shrink-0" style={{ width: size, height: size }}>
        {(name || 'C')[0]}
      </div>
    )
  }
  // White-on-black logos (companies.logo_needs_dark_bg): on a dark rounded strip
  return (
    <div data-testid="gym-logo" data-dark={dark ? '1' : '0'} className={`shrink-0 flex items-center ${dark ? 'bg-gray-900 rounded-xl px-3 py-1.5' : ''}`}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={url} alt={name} style={{ height: dark ? size - 12 : size, maxWidth: size * 4 }} className={`object-contain ${dark ? '' : 'rounded-xl'}`} />
    </div>
  )
}

export default function CoachProfileView({ profile, preview = false }: { profile: PublicCoachProfile; preview?: boolean }) {
  const p = profile
  const meta = [
    p.years_coaching != null ? `${p.years_coaching} year${p.years_coaching === 1 ? '' : 's'} coaching` : '',
    p.languages ? `Speaks ${p.languages}` : '',
  ].filter(Boolean)

  return (
    <div data-testid="coach-profile-view" className="bg-gray-50 text-gray-900 min-h-full" style={{ fontFamily: 'Inter, -apple-system, "Segoe UI", Roboto, Arial, sans-serif' }}>
      <div className="h-1.5 bg-orange-500" />
      <div className="max-w-md mx-auto px-4 py-5 space-y-4">
        {/* Gym */}
        <div className="flex items-center gap-3">
          <GymLogo url={p.gym.logo_url} name={p.gym.name} dark={p.gym.logo_needs_dark_bg} />
          <p className="font-semibold text-gray-900 truncate">{p.gym.name}</p>
        </div>

        {/* Coach */}
        <section className="bg-white rounded-2xl shadow-sm border border-gray-100 p-5 text-center">
          {p.coach.photo_url ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={p.coach.photo_url} alt={p.coach.name} className="w-28 h-28 rounded-full object-cover mx-auto border-4 border-orange-100" />
          ) : (
            <div className="w-28 h-28 rounded-full bg-orange-100 text-orange-600 text-3xl font-bold flex items-center justify-center mx-auto" aria-hidden="true">
              {initials(nameWithoutCoach(p.coach.name))}
            </div>
          )}
          <h1 data-testid="coach-profile-name" className="text-2xl font-bold mt-3">{coachTitle(p.coach.name)}</h1>
          {p.tagline && <p className="text-gray-600 mt-1">{p.tagline}</p>}
          {p.categories.length > 0 && (
            <div className="flex flex-wrap justify-center gap-2 mt-3">
              {p.categories.map(c => (
                <span key={c} className="text-xs font-medium px-3 py-1 rounded-full bg-orange-50 text-orange-700 border border-orange-200">{c}</span>
              ))}
            </div>
          )}
          {meta.length > 0 && <p className="text-sm text-gray-500 mt-3">{meta.join(' · ')}</p>}
        </section>

        {/* Coaching record: only the numbers switched on and past their floors */}
        {p.stats.length > 0 && (
          <section data-testid="coach-profile-stats" className="bg-white rounded-2xl shadow-sm border border-gray-100 p-5">
            <h2 className="text-xs font-semibold text-gray-500 uppercase tracking-wider mb-3">Coaching record</h2>
            <div className={`grid gap-3 ${p.stats.length === 1 ? 'grid-cols-1' : p.stats.length === 2 ? 'grid-cols-2' : 'grid-cols-3'}`}>
              {p.stats.map(s => (
                <div key={s.key} data-testid={`coach-stat-${s.key}`} className="bg-orange-50 rounded-xl p-3 text-center">
                  <p className="text-2xl font-bold text-orange-600">{s.value.toLocaleString('en-US')}</p>
                  <p className="text-[11px] text-gray-600 leading-tight mt-1">{s.label}</p>
                </div>
              ))}
            </div>
          </section>
        )}

        {(p.bio || p.certifications.length > 0) && (
          <section className="bg-white rounded-2xl shadow-sm border border-gray-100 p-5 space-y-4">
            {p.bio && (
              <div>
                <h2 className="text-xs font-semibold text-gray-500 uppercase tracking-wider mb-2">About</h2>
                <p className="text-sm text-gray-700 whitespace-pre-line leading-relaxed">{p.bio}</p>
              </div>
            )}
            {p.certifications.length > 0 && (
              <div>
                <h2 className="text-xs font-semibold text-gray-500 uppercase tracking-wider mb-2">Certifications</h2>
                <ul className="space-y-1.5">
                  {p.certifications.map(c => (
                    <li key={c} className="text-sm text-gray-700 flex gap-2"><span className="text-orange-500">✓</span><span>{c}</span></li>
                  ))}
                </ul>
              </div>
            )}
          </section>
        )}

        {/* Contact: the gym's WhatsApp, never the coach's own number */}
        <div className="space-y-2">
          {p.gym.whatsapp && (
            <a data-testid="coach-trial" href={trialLink(p.gym.whatsapp, p.coach.name)} target="_blank" rel="noopener noreferrer"
              className="block w-full text-center bg-orange-500 hover:bg-orange-600 text-white font-semibold py-3 rounded-xl transition">
              Ask about a trial session
            </a>
          )}
          {p.instagram && (
            <a href={instagramUrl(p.instagram)} target="_blank" rel="noopener noreferrer"
              className="block w-full text-center bg-white border border-gray-200 text-gray-800 font-medium py-3 rounded-xl hover:border-gray-300 transition">
              Instagram · @{p.instagram}
            </a>
          )}
        </div>

        <p className="text-center text-xs text-gray-400 pt-2">
          {p.address ? `${p.address} · ` : ''}Profile by CoachBoard
        </p>
        {preview && !p.address && (
          <p className="text-center text-xs text-amber-600">This gym has no web address yet, so the page can&apos;t be opened outside the app. Ask CoachBoard.</p>
        )}
      </div>
    </div>
  )
}
