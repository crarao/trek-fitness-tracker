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
