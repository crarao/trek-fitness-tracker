// Manager logins (role 'partner') and what each one may do (8 Dec, Gigagym; ROADMAP #125).
// Super admin adds the owner; the owner adds managers (up to companies.partner_limit, set by super admin) and picks,
// per manager, what they may see and do. Stored in profiles.staff_permissions (jsonb): a key set to false = not
// allowed; a missing key or an empty column = allowed, so partners added before this keep full access.
// The database enforces the same switches (supabase/migrations/20261208120000_manager_permissions.sql,
// public.staff_can()); the server routes check them with staffCan(); pages hide what a manager can't use.
// The visible word for the role is per gym (companies.partner_word, super admin only; empty = "Partner"):
// the role, routes and variables keep the name partner. Check: scripts/check-staff-permissions.ts

export const PERMISSION_KEYS = ['money', 'members', 'leads', 'coaches', 'training'] as const
export type PermissionKey = typeof PERMISSION_KEYS[number]
export type StaffPermissions = Partial<Record<PermissionKey, boolean>>

// The switches on the owner's Managers section, in this order
export const PERMISSIONS: { key: PermissionKey; label: string; hint: string }[] = [
  { key: 'money', label: 'See money', hint: 'Fees paid, revenue, amounts and what the gym pays CoachBoard' },
  { key: 'members', label: 'Add and edit members', hint: 'Add, edit, renew, put on hold, archive; record fees collected' },
  { key: 'leads', label: 'Enquiries', hint: 'The enquiries (leads) list and follow-ups' },
  { key: 'coaches', label: 'Manage coaches', hint: 'Add coaches, turn them off, reset their passwords' },
  { key: 'training', label: 'Plans, sessions and attendance', hint: 'Make plans, log sessions, give feedback, take attendance' },
]

// Owner-level roles: the owner always has everything; a partner has what their switches allow
export function staffCan(role: string | null | undefined, permissions: unknown, key: PermissionKey): boolean {
  if (role === 'super_admin' || role === 'company_admin') return true
  if (role !== 'partner') return false
  const p = permissions && typeof permissions === 'object' ? (permissions as Record<string, unknown>) : null
  return p?.[key] !== false
}

// What gets saved: only the known keys, each a real boolean (anything else = allowed)
export function normalizePermissions(input: unknown): Record<PermissionKey, boolean> {
  const p = input && typeof input === 'object' ? (input as Record<string, unknown>) : {}
  const out = {} as Record<PermissionKey, boolean>
  for (const k of PERMISSION_KEYS) out[k] = p[k] !== false
  return out
}

// "Full access" / "No money · No enquiries" (the switches that are off)
export function permissionSummary(permissions: unknown): string {
  const off = PERMISSIONS.filter(p => !staffCan('partner', permissions, p.key))
  if (!off.length) return 'Full access'
  if (off.length === PERMISSIONS.length) return 'View only'
  return off.map(p => 'No ' + SHORT[p.key]).join(' · ')
}
const SHORT: Record<PermissionKey, string> = {
  money: 'money', members: 'member edits', leads: 'enquiries', coaches: 'coach admin', training: 'training',
}

// The gym's word for a partner login: "Manager", "Branch Manager"…; empty = "Partner"
export const DEFAULT_PARTNER_WORD = 'Partner'
export function partnerWord(company: { partner_word?: string | null } | null | undefined): string {
  const w = (company?.partner_word || '').trim().replace(/\s+/g, ' ')
  return w || DEFAULT_PARTNER_WORD
}
export function partnerWordPlural(company: { partner_word?: string | null } | null | undefined): string {
  const w = partnerWord(company)
  return /s$/i.test(w) ? w : w + 's'
}

// Super admin's box: 2–20 letters / spaces / hyphens, or empty for the default
export function partnerWordProblem(word: string): string | null {
  const w = word.trim().replace(/\s+/g, ' ')
  if (!w) return null
  if (w.length < 2 || w.length > 20) return 'Use 2 to 20 characters'
  if (!/^[A-Za-z][A-Za-z -]*$/.test(w)) return 'Letters, spaces and hyphens only'
  return null
}

// Shown when a manager whose login was turned off still has an open session
export const PARTNER_OFF_MESSAGE = 'Your login is turned off. Ask the gym owner.'

// Plans, sessions and attendance: a coach always (their own rules apply), the owner always, a partner by the switch.
// Pages that save training (roll call, All of today) open view only when this is false.
export function canTrain(role: string | null | undefined, permissions: unknown): boolean {
  return role === 'coach' || staffCan(role, permissions, 'training')
}
export const TRAINING_OFF_MESSAGE = 'View only: plans, sessions and attendance are turned off for your login. Ask the gym owner.'
