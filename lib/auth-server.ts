// Server-only: who is calling an API route, and are they allowed?
// Every /api route must call getCaller() first and return its error if there is one.
import { cookies } from 'next/headers'
import { NextResponse } from 'next/server'
import { createServerClient } from '@supabase/ssr'
import { createClient } from '@supabase/supabase-js'
import { staffCan, PARTNER_OFF_MESSAGE, type PermissionKey } from '@/lib/staff-permissions'
import { companyOff, COMPANY_OFF_MESSAGE } from '@/lib/company-type'

export type Role = 'super_admin' | 'company_admin' | 'partner' | 'client' | 'coach'

export type Caller = {
  userId: string
  role: Role
  companyId: string | null
  // profiles.staff_permissions (managers = role 'partner'; null = everything allowed). Read with callerCan().
  permissions: unknown
}

export const STAFF: Role[] = ['super_admin', 'company_admin', 'partner']

// Routes coaches may also call (plans only; ROADMAP #40). Every other route stays STAFF.
export const PLAN_ROLES: Role[] = [...STAFF, 'coach']

// Shown when a coach whose login was turned off still has an open session
export const COACH_OFF_MESSAGE = 'Your login is turned off. Ask the owner.'

// Shown when an archived client (profiles.archived_at set) still has an open session or tries to log in.
// Restore (archived_at back to null) gives access back on the next request: no Auth ban for clients.
export const CLIENT_OFF_MESSAGE = 'Your account is inactive. Please contact your gym.'

// Same admin-client pattern as the routes use; only for reading profiles here.
function adminClient() {
  return createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SECRET_KEY!,
    { auth: { autoRefreshToken: false, persistSession: false } }
  )
}

// Reads the Supabase login cookie the browser sends with every same-site request
// and confirms it with Supabase. Returns the caller, or a ready-to-return error.
export async function getCaller(
  allowedRoles: Role[]
): Promise<{ caller: Caller; error: null } | { caller: null; error: NextResponse }> {
  const cookieStore = await cookies()
  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!,
    {
      cookies: {
        getAll() {
          return cookieStore.getAll()
        },
        setAll(cookiesToSet) {
          // Lets Supabase refresh an expiring session; safe to ignore if not allowed here
          try {
            cookiesToSet.forEach(({ name, value, options }) => cookieStore.set(name, value, options))
          } catch { /* read-only context */ }
        },
      },
    }
  )

  const { data: { user } } = await supabase.auth.getUser()
  if (!user) {
    return { caller: null, error: NextResponse.json({ error: 'Not logged in' }, { status: 401 }) }
  }

  // '*' so this keeps working before the staff_permissions column exists; the company's is_active with it
  const joined = await adminClient()
    .from('profiles')
    .select('*, company:company_id(is_active)')
    .eq('id', user.id)
    .single()
  // If the company join ever fails, read the profile alone (no company check) rather than refuse everyone
  const profile = joined.error ? (await adminClient().from('profiles').select('*').eq('id', user.id).single()).data : joined.data

  const role = profile?.role as Role | undefined
  if (!role || !allowedRoles.includes(role)) {
    return { caller: null, error: forbidden() }
  }
  // A turned-off coach (archived_at set) is refused even if their session is still open
  if (role === 'coach' && profile?.archived_at) {
    return { caller: null, error: NextResponse.json({ error: COACH_OFF_MESSAGE }, { status: 403 }) }
  }
  // An archived client is refused the same way (same field, archived_at)
  if (role === 'client' && profile?.archived_at) {
    return { caller: null, error: NextResponse.json({ error: CLIENT_OFF_MESSAGE }, { status: 403 }) }
  }

  // A manager (partner) the owner turned off: same field, plus an Auth ban (/api/managers)
  if (role === 'partner' && profile?.archived_at) {
    return { caller: null, error: NextResponse.json({ error: PARTNER_OFF_MESSAGE }, { status: 403 }) }
  }

  // Company deactivated by super admin: every login of it is refused
  if (role !== 'super_admin' && companyOff(profile?.company)) {
    return { caller: null, error: NextResponse.json({ error: COMPANY_OFF_MESSAGE }, { status: 403 }) }
  }

  return {
    caller: { userId: user.id, role, companyId: profile?.company_id ?? null, permissions: profile?.staff_permissions ?? null },
    error: null,
  }
}

// May this caller use this part of the app? Owner and super admin always; a manager by their switches
// (lib/staff-permissions.ts); coaches only for training (their own fixed rules apply on top).
export function callerCan(caller: Caller, key: PermissionKey): boolean {
  if (caller.role === 'coach') return key === 'training'
  return staffCan(caller.role, caller.permissions, key)
}

// Ready-made 403 for a manager whose switch is off
export function notPermitted(what: string) {
  return NextResponse.json({ error: `${what} is turned off for your login. Ask the owner.` }, { status: 403 })
}

export function forbidden() {
  return NextResponse.json({ error: 'Not allowed' }, { status: 403 })
}

// Staff may act on a client only inside their own gym; super admin may act on anyone.
// Coaches may act only on PT clients of their own gym.
// Returns null if allowed, or an error response.
export async function checkCanManageClient(caller: Caller, targetUserId: string): Promise<NextResponse | null> {
  if (caller.role === 'super_admin') return null
  if (!caller.companyId) return forbidden()

  const { data: target } = await adminClient()
    .from('profiles')
    .select('role, company_id, client_type')
    .eq('id', targetUserId)
    .single()

  if (caller.role === 'coach' && target?.client_type !== 'pt') return forbidden()
  if (!target || target.role !== 'client' || target.company_id !== caller.companyId) {
    return forbidden()
  }
  return null
}

// Primary coach (profiles.primary_coach_id) must be null or an active coach of the client's gym.
// Returns null if fine, or an error response.
export async function checkPrimaryCoach(companyId: string | null, coachId: unknown): Promise<NextResponse | null> {
  if (coachId === null || coachId === undefined || coachId === '') return null
  if (typeof coachId !== 'string' || !companyId) {
    return NextResponse.json({ error: 'Primary coach must be an active coach of this gym' }, { status: 400 })
  }
  const { data: coach } = await adminClient()
    .from('profiles')
    .select('role, company_id, archived_at')
    .eq('id', coachId)
    .single()
  if (!coach || coach.role !== 'coach' || coach.company_id !== companyId || coach.archived_at) {
    return NextResponse.json({ error: 'Primary coach must be an active coach of this gym' }, { status: 400 })
  }
  return null
}
