// Coach profile (17 Dec 2026): the coach's own page (<gym>.getcoachboard.com/coaches/<handle>) and the
// "Your coach" block at the end of a client's progress / monthly report. Rules only (no database calls):
// shared by the edit screen (app/coach/profile), the owner's read-only view, the public page and the PDF.
// Server reads: lib/coach-profile-server.ts. SQL: supabase/migrations/20261217120000_coach_profiles.sql.
// Check: scripts/check-coach-profile.ts.
import { ROOT_DOMAIN } from './tenant'

// The fixed list a coach picks from (max 4). Change it here; saved rows keep whatever they picked.
export const COACH_CATEGORIES = [
  'Strength training',
  'Fat loss',
  'Muscle gain',
  'Beginners',
  "Women's fitness",
  'Seniors 50+',
  'Mobility',
  'Sports conditioning',
  'Online coaching',
] as const

export const MAX_CATEGORIES = 4
export const TAGLINE_MAX = 60
export const BIO_MAX = 400
export const LANGUAGES_MAX = 80
export const MAX_CERTIFICATIONS = 8
export const CERTIFICATION_MAX = 80
export const YEARS_MAX = 60

// A number shows on the public page (and the report) only once it passes its floor
export const STAT_FLOORS = { sessions: 20, clients: 3, months: 1 } as const
export type StatKey = keyof typeof STAT_FLOORS
export const STAT_KEYS: StatKey[] = ['sessions', 'clients', 'months']

export type CoachStats = { sessions: number; clients: number; months: number }
export type StatToggles = { show_sessions: boolean; show_clients: boolean; show_months: boolean }

// What the coach edits (the row in coach_profiles, without ids / handle)
export type CoachProfileFields = StatToggles & {
  tagline: string | null
  categories: string[]
  years_coaching: number | null
  languages: string | null
  bio: string | null
  certifications: string[]
  instagram: string | null
}

export type CoachProfileRow = CoachProfileFields & {
  id: string
  user_id: string
  company_id: string
  handle: string
  updated_at?: string | null
}

export const EMPTY_PROFILE: CoachProfileFields = {
  tagline: null, categories: [], years_coaching: null, languages: null, bio: null, certifications: [], instagram: null,
  show_sessions: true, show_clients: true, show_months: true,
}

// Everything the public page / Preview / owner view draws. No client names or client data, ever.
export type PublicCoachProfile = {
  gym: { name: string; logo_url: string | null; logo_needs_dark_bg: boolean; whatsapp: string | null }
  coach: { name: string; photo_url: string | null }
  handle: string
  tagline: string | null
  categories: string[]
  years_coaching: number | null
  languages: string | null
  bio: string | null
  certifications: string[]
  instagram: string | null
  stats: ShownStat[]            // only the shown numbers past their floors
  address: string | null        // "infiniti.getcoachboard.com/coaches/imran"; null when the gym has no slug
}

// The block at the end of a report (one stat line, up to 3 categories)
export type CoachCard = {
  name: string
  photo_url: string | null
  tagline: string | null
  categories: string[]
  statLine: string
  address: string | null
}

// ---- Handle ------------------------------------------------------------------------------------

// "Imran Khan" → "imran"; "Coach Priya S" → "priya": the first word of 2+ characters that isn't a title. a–z / 0–9 only.
export function handleFromName(name: string | null | undefined): string {
  const words = (name || '')
    .normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
    .toLowerCase().split(/[^a-z0-9]+/).filter(Boolean)
  const word = words.find(w => w.length >= 2 && !TITLES.has(w)) || words[0] || ''
  return word.slice(0, 24) || 'coach'
}
const TITLES = new Set(['coach', 'dr', 'mr', 'mrs', 'ms', 'miss', 'sir', 'master', 'sensei'])

// First free handle: imran, imran-2, imran-3 …
export function uniqueHandle(base: string, taken: Iterable<string>): string {
  const used = new Set(taken)
  if (!used.has(base)) return base
  for (let n = 2; ; n++) if (!used.has(`${base}-${n}`)) return `${base}-${n}`
}

export const HANDLE_PATTERN = /^[a-z0-9]([a-z0-9-]{0,28}[a-z0-9])?$/
export const validHandle = (h: string | null | undefined) => !!h && HANDLE_PATTERN.test(h)

// ---- Address -----------------------------------------------------------------------------------

export const PROFILE_PATH = '/coaches'

// Written out on the report and the page footer (no https://)
export function profileAddress(slug: string | null | undefined, handle: string | null | undefined): string | null {
  if (!slug || !handle) return null
  return `${slug}.${ROOT_DOMAIN}${PROFILE_PATH}/${handle}`
}

// Preview from inside the app: same address (works on the gym's own address and on getcoachboard.com),
// with ?company= so it also opens on the dev link (no gym addresses on vercel.app)
export const previewPath = (slug: string | null | undefined, handle: string) =>
  `${PROFILE_PATH}/${handle}${slug ? `?company=${encodeURIComponent(slug)}` : ''}`

// ---- Editing -----------------------------------------------------------------------------------

// Tapping a chip: on → off; off → on unless 4 are already picked (a 5th tap does nothing)
export function toggleCategory(picked: string[], category: string): string[] {
  if (picked.includes(category)) return picked.filter(c => c !== category)
  if (picked.length >= MAX_CATEGORIES) return picked
  return [...picked, category]
}

export const pickedText = (n: number) => `${n} of ${MAX_CATEGORIES} picked`

// "@imran.fit", "instagram.com/imran.fit/", "https://www.instagram.com/imran.fit?x" → "imran.fit"
export function cleanInstagram(raw: string | null | undefined): string | null {
  let v = (raw || '').trim()
  if (!v) return null
  v = v.replace(/^https?:\/\//i, '').replace(/^(www\.)?instagram\.com\//i, '').replace(/^@/, '')
  v = v.split(/[/?#\s]/)[0]
  return v || null
}
export const INSTAGRAM_PATTERN = /^[A-Za-z0-9._]{1,30}$/
export const instagramUrl = (handle: string) => `https://instagram.com/${handle}`

const text = (v: unknown, max: number): string | null => {
  if (typeof v !== 'string') return null
  const t = v.trim().replace(/\s+/g, ' ')
  return t ? t.slice(0, max) : null
}

// Checks and tidies what the edit screen sent. The server runs it again before saving.
export function cleanProfile(raw: Record<string, unknown>): { value: CoachProfileFields; problem: string | null } {
  const categories = Array.isArray(raw.categories)
    ? [...new Set(raw.categories.filter((c): c is string => typeof c === 'string' && (COACH_CATEGORIES as readonly string[]).includes(c)))]
    : []
  const certifications = Array.isArray(raw.certifications)
    ? raw.certifications.map(c => text(c, CERTIFICATION_MAX)).filter((c): c is string => !!c)
    : []
  const yearsRaw = raw.years_coaching
  const years = yearsRaw === null || yearsRaw === undefined || yearsRaw === '' ? null : Number(yearsRaw)
  const bio = typeof raw.bio === 'string' ? raw.bio.trim() : ''
  const tagline = typeof raw.tagline === 'string' ? raw.tagline.trim().replace(/\s+/g, ' ') : ''
  const instagram = cleanInstagram(typeof raw.instagram === 'string' ? raw.instagram : null)

  const value: CoachProfileFields = {
    tagline: tagline || null,
    categories,
    years_coaching: years === null || Number.isNaN(years) ? null : Math.round(years),
    languages: text(raw.languages, LANGUAGES_MAX),
    bio: bio || null,
    certifications,
    instagram,
    show_sessions: raw.show_sessions !== false,
    show_clients: raw.show_clients !== false,
    show_months: raw.show_months !== false,
  }

  let problem: string | null = null
  if (tagline.length > TAGLINE_MAX) problem = `Keep the tagline to ${TAGLINE_MAX} characters`
  else if (bio.length > BIO_MAX) problem = `Keep About to ${BIO_MAX} characters`
  else if (categories.length > MAX_CATEGORIES) problem = `Pick up to ${MAX_CATEGORIES} categories`
  else if (certifications.length > MAX_CERTIFICATIONS) problem = `Up to ${MAX_CERTIFICATIONS} certifications`
  else if (years !== null && (Number.isNaN(years) || years < 0 || years > YEARS_MAX)) problem = 'Years coaching should be a number from 0 to 60'
  else if (instagram && !INSTAGRAM_PATTERN.test(instagram)) problem = "That doesn't look like an Instagram handle"
  return { value, problem }
}

// Certifications are typed one per line on the edit screen
export const certificationsFromText = (t: string) => t.split('\n').map(x => x.trim()).filter(Boolean)

// ---- Numbers -----------------------------------------------------------------------------------

// Whole months from the first logged session to today ('YYYY-MM-DD' both); 0 before a full month
export function monthsSince(firstIso: string | null | undefined, todayIso: string): number {
  if (!firstIso) return 0
  const [fy, fm, fd] = firstIso.slice(0, 10).split('-').map(Number)
  const [ty, tm, td] = todayIso.slice(0, 10).split('-').map(Number)
  let months = (ty - fy) * 12 + (tm - fm)
  if (td < fd) months -= 1
  return Math.max(0, months)
}

const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString('en-US')} ${n === 1 ? one : many}`

export const STAT_LABELS: Record<StatKey, string> = {
  sessions: 'Sessions coached',
  clients: 'Clients coached',
  months: 'Months on CoachBoard',
}
const STAT_TEXT: Record<StatKey, (n: number) => string> = {
  sessions: n => `${plural(n, 'session')} coached`,
  clients: n => `${plural(n, 'client')} coached`,
  months: n => `${plural(n, 'month')} on CoachBoard`,
}
const FLOOR_NOUN: Record<StatKey, (n: number) => string> = {
  sessions: n => plural(n, 'session'),
  clients: n => plural(n, 'client'),
  months: n => plural(n, 'month'),
}

export const passesFloor = (key: StatKey, value: number) => value >= STAT_FLOORS[key]
export const toggleKey = (key: StatKey) => `show_${key}` as keyof StatToggles

// "Shows once you reach 20 sessions" (edit screen, under a number still below its floor)
export const floorNote = (key: StatKey) => `Shows once you reach ${FLOOR_NOUN[key](STAT_FLOORS[key])}`

export type ShownStat = { key: StatKey; label: string; value: number; text: string }

// The numbers the public page shows: switched on and past the floor, in a fixed order
export function shownStats(stats: CoachStats, toggles: StatToggles): ShownStat[] {
  return STAT_KEYS
    .filter(k => toggles[toggleKey(k)] && passesFloor(k, stats[k]))
    .map(k => ({ key: k, label: STAT_LABELS[k], value: stats[k], text: STAT_TEXT[k](stats[k]) }))
}

// One line for the report: "240 sessions coached · 18 clients coached"
export const statLine = (shown: ShownStat[]) => shown.map(s => s.text).join(' · ')

// ---- Contact -----------------------------------------------------------------------------------

export const firstNameOf = (name: string | null | undefined) => (name || '').trim().split(/\s+/)[0] || ''

// The name without a "Coach" the coach typed in front of it ("Coach Srinivas" → "Srinivas"), so the page, the report
// and the WhatsApp text never read "Coach Coach …" (18 Dec). A name that is only "Coach" is kept as it is.
export function nameWithoutCoach(name: string | null | undefined): string {
  const trimmed = (name || '').trim().replace(/\s+/g, ' ')
  const rest = trimmed.replace(/^(coach\.?\s+)+/i, '')
  return rest || trimmed
}
// "Coach Srinivas" for headings, whether the saved name is "Srinivas" or "Coach Srinivas"
export const coachTitle = (name: string | null | undefined) => `Coach ${nameWithoutCoach(name)}`.trim()

// Pre-filled WhatsApp to the gym from the public page
export const trialMessage = (coachName: string) => `Hi, I'd like to know about training with Coach ${firstNameOf(nameWithoutCoach(coachName)) || coachName}`
export const trialLink = (waDigits: string, coachName: string) =>
  `https://wa.me/${waDigits}?text=${encodeURIComponent(trialMessage(coachName))}`

// The report block: up to 3 categories, one stat line
export function cardFrom(p: PublicCoachProfile): CoachCard {
  return {
    name: p.coach.name,
    photo_url: p.coach.photo_url,
    tagline: p.tagline,
    categories: p.categories.slice(0, 3),
    statLine: statLine(p.stats),
    address: p.address,
  }
}

// Browser: the report block for one coach (null = no profile yet, not set up, or no access). Never throws.
export async function fetchCoachCard(coachId: string): Promise<CoachCard | null> {
  try {
    const r = await fetch(`/api/coach-profile?coach=${encodeURIComponent(coachId)}`)
    if (!r.ok) return null
    const j = await r.json() as { profile?: PublicCoachProfile | null }
    return j.profile ? cardFrom(j.profile) : null
  } catch {
    return null
  }
}
