// Company type (set by super admin): 'gym' or 'coach' (an individual / personal coach).
// A 'coach' company is one person: no coach logins, no partner logins, no coach assignment.
// Separate from in-gym vs online coaching mode (not built here).
// Use these helpers everywhere; don't compare company_type strings in pages or routes.
// Safe in the browser and on the server (no imports).

export type CompanyType = 'gym' | 'coach'

export const COMPANY_TYPES: { value: CompanyType; label: string }[] = [
  { value: 'gym', label: 'Gym' },
  { value: 'coach', label: 'Individual coach' },
]

// Missing / unknown values count as 'gym' (the column default), so nothing changes before the SQL runs
export function companyType(company: { company_type?: string | null } | null | undefined): CompanyType {
  return company?.company_type === 'coach' ? 'coach' : 'gym'
}

export function isCoachCompany(company: { company_type?: string | null } | null | undefined): boolean {
  return companyType(company) === 'coach'
}

export function isGym(company: { company_type?: string | null } | null | undefined): boolean {
  return companyType(company) === 'gym'
}

export function companyTypeLabel(company: { company_type?: string | null } | null | undefined): string {
  return isCoachCompany(company) ? 'Individual coach' : 'Gym'
}

// Shown by the APIs that refuse coach / partner logins for an individual coach's company
export const COACH_COMPANY_NO_STAFF = 'This is an individual coach account: it has no coach or partner logins. Super admin can change the company type to Gym.'
// Shown when a sensei login is refused for an individual karate master (managers are allowed there)
export const SOLO_DOJO_NO_SENSEI = 'This is an individual master\'s dojo without sensei logins. Super admin can turn on Sensei logins for it.'

type TypedCompany = { company_type?: string | null; business_type?: string | null; sensei_logins_enabled?: boolean | null } | null | undefined

// An individual karate master (12 Dec): Company type Individual coach + Business type Martial arts.
// No sensei logins, but managers (partner logins, e.g. someone who collects fees) are allowed up to partner_limit.
export function isSoloDojo(company: TypedCompany): boolean {
  return isCoachCompany(company) && company?.business_type === 'martial_arts'
}

// May this company have coach / sensei logins? Gyms and dojos yes; individual coaches no, except a solo dojo with
// Super Admin's "Sensei logins" switch on (companies.sensei_logins_enabled, 12 Dec,
// supabase/migrations/20261212130000_sensei_logins.sql; missing column = off). Their senseis have exactly the rights
// of a dojo's senseis (role coach).
export function coachLoginsAllowed(company: TypedCompany): boolean {
  return !isCoachCompany(company) || (isSoloDojo(company) && company?.sensei_logins_enabled === true)
}

// One teacher, no coach / sensei staff: an individual coach, or a solo dojo without the Sensei logins switch. Pages
// use this (not isCoachCompany) to hide the Coaches / Senseis section, the primary coach picker, "by Coach X" /
// "covering" labels and the owner's own name on "by …" lines.
export function noStaffCoaches(company: TypedCompany): boolean {
  return !coachLoginsAllowed(company)
}

// May this company have manager (partner) logins? Gyms yes; individual coaches no, except a solo dojo.
// One rule for create-user, the owner's Managers section, the dojo home ⋯ menu and Super Admin's Partner Logins.
export function managersAllowed(company: TypedCompany): boolean {
  return !isCoachCompany(company) || isSoloDojo(company)
}

// The owner's title in the header ("DSSKA · Master"): companies.owner_word (super admin sets it, 2–20 characters;
// supabase/migrations/20261212120000_owner_word.sql), else "Master" for a solo dojo and "Owner" for everyone else.
export const DEFAULT_OWNER_WORD = 'Owner'
export const SOLO_DOJO_OWNER_WORD = 'Master'
export function defaultOwnerWord(company: TypedCompany): string {
  return isSoloDojo(company) ? SOLO_DOJO_OWNER_WORD : DEFAULT_OWNER_WORD
}
export function ownerWord(company: (TypedCompany & { owner_word?: string | null }) | null | undefined): string {
  const w = (company?.owner_word || '').trim().replace(/\s+/g, ' ')
  return w || defaultOwnerWord(company)
}

// Who marked attendance / saved a class: in an individual coach's company the owner is the only teacher, so their
// own name is noise ("by Anand" on every batch). Hide it there; a manager's name still shows. A solo dojo with
// senseis shows every name, like a dojo.
export function showMarkerName(company: TypedCompany, markerRole: string | null | undefined): boolean {
  return !(noStaffCoaches(company) && markerRole === 'company_admin')
}

// A company the super admin deactivated (companies.is_active false, Super Admin → Companies → Deactivate):
// every login of that company is locked out (proxy.ts → /login?off=company, getCaller 403, login page).
// Nothing is deleted; Activate lets them in again on their next request. Missing value = active.
export const COMPANY_OFF_MESSAGE = 'This account is inactive. Please contact CoachBoard.'
export function companyOff(company: { is_active?: boolean | null } | null | undefined): boolean {
  return company?.is_active === false
}
