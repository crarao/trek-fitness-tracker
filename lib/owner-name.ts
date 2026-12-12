// Owner logins made before 2 Dec 2026 were saved with full_name "<Company> Admin" (Create company had no
// owner's name field). That is not a person's name: the dashboard header shows just "Owner" for it, and
// Super Admin → Companies → Edit → Admin Login → Rename starts empty. Check: scripts/check-owner-name.ts
export function isPlaceholderOwnerName(name: string | null | undefined): boolean {
  const n = (name || '').trim()
  return !n || /\sadmin$/i.test(n) || /^admin$/i.test(n)
}

// The header line under the gym name: "Anand Rao · Owner" / "Grand Master Kushal · Partner" (the full name as
// saved, spaces kept, so titles stay; 7 Dec: an owner renamed the dojo to see his own title, which senseis then saw
// as the dojo's name); just the role when there is no real name; '' for any other role or before the profile has loaded
export function signedInLabel(role: string | null | undefined, fullName: string | null | undefined): string {
  const word = role === 'partner' ? 'Partner' : role === 'company_admin' ? 'Owner' : ''
  if (!word) return ''
  const name = isPlaceholderOwnerName(fullName) ? '' : (fullName || '').trim().replace(/\s+/g, ' ')
  return name ? `${name} · ${word}` : word
}

// The owner / partner header, laid out like the sensei's (7 Dec, DSSKA: the owner's name sat small and grey under the
// dojo name while senseis got a big white "Hi Dhanvanthi"): name = the full saved name, spaces and titles kept
// ("Grand Master"), shown big with "DSSKA · Owner" under it; '' for the old "<Company> Admin" placeholder
// (the header then keeps the gym name big). role = "Owner" / "Partner" ('' for other roles or before loading).
// partnerWord = the gym's word for a partner login (companies.partner_word, e.g. "Manager"; lib/staff-permissions.ts);
// ownerWord = the owner's title (companies.owner_word, else "Master" for a solo dojo; lib/company-type.ts ownerWord)
export function staffHeader(role: string | null | undefined, fullName: string | null | undefined, partnerWord = 'Partner', ownerWord = 'Owner'): { name: string; role: string } {
  const word = role === 'partner' ? partnerWord : role === 'company_admin' ? ownerWord : ''
  if (!word) return { name: '', role: '' }
  const name = isPlaceholderOwnerName(fullName) ? '' : (fullName || '').trim().replace(/\s+/g, ' ')
  return { name, role: word }
}

// The small line under the name in the owner / partner header (12 Dec): "DSSKA · Owner". For an individual coach
// company (one person, usually named after them) the company name is left off when it repeats the owner's own name,
// so "Shubhan" + company "Shubhan Raju" reads "Shubhan / Master", not "Shubhan / Shubhan Raju · Master".
// "Repeats" = every word of the shorter name is in the longer one (case and spaces ignored). Partners always keep it.
export function nameRepeats(personName: string | null | undefined, companyName: string | null | undefined): boolean {
  const words = (t: string | null | undefined) => (t || '').toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, ' ').split(/\s+/).filter(Boolean)
  const a = words(personName), b = words(companyName)
  if (!a.length || !b.length) return false
  const [short, long] = a.length <= b.length ? [a, b] : [b, a]
  return short.every(w => long.includes(w))
}

export function staffSubline(head: { name: string; role: string }, companyName: string | null | undefined,
  opts: { soloCompany?: boolean; isOwner?: boolean; fallback?: string } = {}): string {
  if (!head.name) return head.role || opts.fallback || ''
  const company = (companyName || '').trim() || 'CoachBoard'
  if (opts.soloCompany && opts.isOwner && nameRepeats(head.name, companyName)) return head.role
  return `${company} · ${head.role}`
}
