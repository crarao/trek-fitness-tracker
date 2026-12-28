import { createServerClient } from '@supabase/ssr'
import { createClient } from '@supabase/supabase-js'
import { NextResponse, type NextRequest } from 'next/server'
import { tenantSlugFromHost, rootHost } from '@/lib/tenant'
import { staffCan, type PermissionKey } from '@/lib/staff-permissions'
import { companyOff } from '@/lib/company-type'

// Next.js 16 "proxy" (formerly middleware): runs on the server before app pages load.
// 1. Must be logged in (Supabase session cookie, verified with Supabase).
// 2. Must have the right role for the section; otherwise sent to their own home screen.
// 3. A coach whose login was turned off, or an archived client (archived_at set), is sent to /login
//    (?off=coach / ?off=client), where the open session is signed out.
// 4. Gym subdomains (syedfitness.getcoachboard.com, lib/tenant.ts): the whole app runs there.
//    Unknown gym → main site. "/" → /dashboard (logged out → branded /login). A login from another
//    gym is sent to /login?off=gym (signed out there). Super admin may use any gym's address.
// 5. Every login of a company the super admin deactivated (companies.is_active false) is sent to
//    /login?off=company (signed out there). Activate = in again.
//
//   Section            Roles
//   /admin             super_admin
//   /coach             coach
//   /company/client    company_admin, partner, coach   (coaches open PT clients; RLS limits them to PT)
//   /company/attendance, /company/grading  company_admin, partner, coach (grading: coaches read only, RLS;
//                      incl. /company/attendance/reports, the dojo class reports)
//   /company/activities company_admin, partner         (dojo class activities; senseis tick them on the roll call)
//   /company/holidays  company_admin, partner          (dojo holiday calendar)
//   /company/absentees company_admin, partner          (today's absentees, WhatsApp to parents)
//   /company/templates company_admin, partner, coach   (plan templates; managers need the training switch)
//   /company           company_admin, partner          (incl. /company/leads, /company/exercises, /company/today, /company/billing,
//                                                      /company/money = payments, managers need the money switch,
//                                                      /company/staff = staff attendance, managers need the coaches switch,
//                                                      /company/parent-form = the parent form link, managers need the members switch)
//   /client            client
//   /dashboard         any logged-in user (routes by role)
//   A manager (partner) also needs the page's switch: PAGE_PERMISSIONS below.

type Role = 'super_admin' | 'company_admin' | 'partner' | 'client' | 'coach'

const HOME: Record<Role, string> = {
  super_admin: '/admin',
  company_admin: '/company',
  partner: '/company',
  client: '/client',
  coach: '/coach',
}

// Which roles may open each section. /dashboard is open to any logged-in user (the proxy sends it to HOME[role]).
// SECTIONS.find takes the first match, so /company/client must come before /company.
// Pages that need a login. Everything else (/, /login, /coaches/<handle> = public coach page, /join/<code> = parent form, ...) is public;
// /coaches is not under /coach, so it isn't caught by the '/coach' entry. On a gym subdomain the proxy
// still runs there to check the gym exists.
const PROTECTED = ['/admin', '/coach', '/company', '/client', '/dashboard']

const SECTIONS: { prefix: string; roles: Role[] }[] = [
  { prefix: '/admin', roles: ['super_admin'] },
  { prefix: '/coach', roles: ['coach'] },
  { prefix: '/company/client', roles: ['company_admin', 'partner', 'coach'] },
  // Attendance (#78): senseis mark classes too (the month view is read-only for them: no money on it)
  { prefix: '/company/attendance', roles: ['company_admin', 'partner', 'coach'] },
  // Belt grading exams: senseis read them (results), only owner / partner change anything (RLS)
  { prefix: '/company/grading', roles: ['company_admin', 'partner', 'coach'] },
  // Monthly reports (19 Nov): owner / partner for their gym, super admin for any (?company=<id>). Before /company.
  { prefix: '/company/reports', roles: ['company_admin', 'partner', 'super_admin'] },
  // Dojo class activities list (19 Nov): owner / partner edit it; senseis only tick them on the roll call
  { prefix: '/company/activities', roles: ['company_admin', 'partner'] },
  // Dojo holidays calendar (19 Nov): owner / partner; senseis see "No classes" on the roll call and their home
  { prefix: '/company/holidays', roles: ['company_admin', 'partner'] },
  // Today's absentees + the absence WhatsApp (19 Nov): owner / partner only (they send the messages)
  { prefix: '/company/absentees', roles: ['company_admin', 'partner'] },
  // Plan templates (19 Dec): coaches build and edit their gym's templates too (the database allows them)
  { prefix: '/company/templates', roles: ['company_admin', 'partner', 'coach'] },
  { prefix: '/company', roles: ['company_admin', 'partner'] },
  { prefix: '/client', roles: ['client'] },
]

// Pages a manager (partner) opens only with that switch on (lib/staff-permissions.ts, 8 Dec #125); otherwise home.
// The database refuses the data anyway; this just avoids an empty page.
const PAGE_PERMISSIONS: { prefix: string; key: PermissionKey }[] = [
  { prefix: '/company/leads', key: 'leads' },
  { prefix: '/company/billing', key: 'money' },
  { prefix: '/company/money', key: 'money' },
  { prefix: '/company/exercises', key: 'training' },
  { prefix: '/company/templates', key: 'training' },
  { prefix: '/company/activities', key: 'training' },
  { prefix: '/company/staff', key: 'coaches' },
  { prefix: '/company/parent-form', key: 'members' },
]

const adminClient = () => createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SECRET_KEY!,
  { auth: { autoRefreshToken: false, persistSession: false } }
)

export async function proxy(request: NextRequest) {
  const path = request.nextUrl.pathname
  const host = request.headers.get('host') || request.nextUrl.host
  const tenantSlug = tenantSlugFromHost(host)
  const isProtected = PROTECTED.some(p => path === p || path.startsWith(p + '/'))

  // Main site, public page: nothing to check
  if (!tenantSlug && !isProtected) return NextResponse.next()

  // Gym subdomain: the gym must exist
  let tenantId: string | null = null
  if (tenantSlug) {
    const { data: company, error } = await adminClient().from('companies').select('id').eq('slug', tenantSlug).maybeSingle()
    // Lookup failed (not "no such gym"): carry on without the gym checks rather than send people away
    if (error) return isProtected ? checkLogin(request, null) : NextResponse.next()
    if (!company) {
      // No such gym: main site. Built from the Host header and set by hand: NextResponse.redirect
      // shortens a URL on nextUrl's own origin to "/", which would keep the visitor on this address.
      const mainSite = `${request.nextUrl.protocol}//${rootHost(host)}/`
      // Local dev only: the server's own URL is localhost:3000 (= the main site), and Next shortens a
      // Location on its own host to "/", which loops on qagym.localhost:3000. Forward with a tiny page instead.
      if (rootHost(host) === request.nextUrl.host) {
        return new NextResponse(`<!doctype html><meta http-equiv="refresh" content="0;url=${mainSite}"><a href="${mainSite}">CoachBoard</a>`,
          { status: 200, headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' } })
      }
      return new NextResponse(null, { status: 307, headers: { Location: mainSite } })
    }
    tenantId = company.id
    if (path === '/') {
      const url = request.nextUrl.clone()
      url.pathname = '/dashboard'
      return NextResponse.redirect(url)
    }
    if (!isProtected) return NextResponse.next()
  }

  return checkLogin(request, tenantId)
}

// Login + role checks for the PROTECTED pages. tenantId = the gym whose subdomain this is, if any.
async function checkLogin(request: NextRequest, tenantId: string | null) {
  const path = request.nextUrl.pathname
  let supabaseResponse = NextResponse.next({ request })

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!,
    {
      cookies: {
        getAll() {
          return request.cookies.getAll()
        },
        setAll(cookiesToSet) {
          cookiesToSet.forEach(({ name, value }) => request.cookies.set(name, value))
          supabaseResponse = NextResponse.next({ request })
          cookiesToSet.forEach(({ name, value, options }) =>
            supabaseResponse.cookies.set(name, value, options)
          )
        },
      },
    }
  )

  const { data: { user }, error: userError } = await supabase.auth.getUser()

  if (!user) {
    const url = request.nextUrl.clone()
    url.pathname = '/login'
    // A turned-off coach / manager is also banned in Supabase Auth, so getUser fails for their open session and
    // the archived_at checks below never run. Send them to the login page with its "turned off" message (it signs
    // the session out). The session cookie is only read to pick the message; nothing is let through.
    if (userError?.code === 'user_banned' || /banned/i.test(userError?.message ?? '')) {
      const { data: { session } } = await supabase.auth.getSession()
      const id = session?.user?.id
      const { data: p } = id ? await adminClient().from('profiles').select('role').eq('id', id).maybeSingle() : { data: null }
      url.search = p?.role === 'partner' ? '?off=partner' : '?off=coach'
    }
    return NextResponse.redirect(url)
  }

  // No section = /dashboard. It used to load a page that read the role again in the browser and then moved on;
  // now the role read below sends the user straight to their home from here (4 Dec: one page load less on every
  // app open, the installed app starts at /dashboard). app/dashboard/page.tsx stays as the fallback.
  const section = SECTIONS.find(s => path === s.prefix || path.startsWith(s.prefix + '/'))

  // Role lookup with the server key so it keeps working once RLS is switched on
  // '*' so staff_permissions is read once its column exists (manager switches); the company's is_active with it
  const joined = await adminClient().from('profiles').select('*, company:company_id(is_active)').eq('id', user.id).single()
  // If the company join ever fails, read the profile alone (no company check) rather than lock everyone out
  const profile = joined.error ? (await adminClient().from('profiles').select('*').eq('id', user.id).single()).data : joined.data
  const role = profile?.role as Role | undefined

  if (!role || !HOME[role]) {
    const url = request.nextUrl.clone()
    url.pathname = '/login'
    return NextResponse.redirect(url)
  }

  // Turned-off coach with a session still open: the login page signs them out and explains
  if (role === 'coach' && profile?.archived_at) {
    const url = request.nextUrl.clone()
    url.pathname = '/login'
    url.search = '?off=coach'
    return NextResponse.redirect(url)
  }

  // Manager (partner) the owner turned off: same, with ?off=partner
  if (role === 'partner' && profile?.archived_at) {
    const url = request.nextUrl.clone()
    url.pathname = '/login'
    url.search = '?off=partner'
    return NextResponse.redirect(url)
  }

  // Archived client with a session still open: same, with the client's message. Restore = in again.
  if (role === 'client' && profile?.archived_at) {
    const url = request.nextUrl.clone()
    url.pathname = '/login'
    url.search = '?off=client'
    return NextResponse.redirect(url)
  }

  // Company deactivated by super admin: every login of it is out (owner, managers, coaches, clients)
  if (role !== 'super_admin' && companyOff(profile?.company)) {
    const url = request.nextUrl.clone()
    url.pathname = '/login'
    url.search = '?off=company'
    return NextResponse.redirect(url)
  }

  // Logged in to another gym's address: the login page signs them out and explains
  if (tenantId && role !== 'super_admin' && profile?.company_id !== tenantId) {
    const url = request.nextUrl.clone()
    url.pathname = '/login'
    url.search = '?off=gym'
    return NextResponse.redirect(url)
  }

  if (!section) {
    const url = request.nextUrl.clone()
    url.pathname = HOME[role]
    url.search = ''
    const res = NextResponse.redirect(url)
    // Keep any refreshed login cookies the check above set
    supabaseResponse.cookies.getAll().forEach(c => res.cookies.set(c))
    return res
  }

  if (!section.roles.includes(role)) {
    const url = request.nextUrl.clone()
    url.pathname = HOME[role]
    url.search = ''
    return NextResponse.redirect(url)
  }

  const needs = role === 'partner' ? PAGE_PERMISSIONS.find(p => path === p.prefix || path.startsWith(p.prefix + '/')) : undefined
  if (needs && !staffCan(role, profile?.staff_permissions, needs.key)) {
    const url = request.nextUrl.clone()
    url.pathname = HOME[role]
    url.search = ''
    return NextResponse.redirect(url)
  }

  return supabaseResponse
}

export const config = {
  // Every page (gym subdomains need the check everywhere), not API routes or static files.
  // API routes check the caller themselves (lib/auth-server.ts).
  matcher: ['/((?!api/|_next/static|_next/image|favicon.ico|sw.js|manifest.json|icon-192.png|icon-512.png|.*\\.svg$).*)'],
}
