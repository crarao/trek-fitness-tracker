import { createClient } from '@supabase/supabase-js'
import { NextResponse } from 'next/server'
import { getCaller, STAFF, forbidden, checkPrimaryCoach, callerCan, notPermitted } from '@/lib/auth-server'
import { normalizePermissions, partnerWord } from '@/lib/staff-permissions'
import { isCoachCompany, managersAllowed, coachLoginsAllowed, isSoloDojo, COACH_COMPANY_NO_STAFF, SOLO_DOJO_NO_SENSEI } from '@/lib/company-type'
import { COUNTRIES } from '@/lib/locale'
import { NO_LOGIN_DOMAIN, generatedStudentLogin, splitE164, toE164, normalizeUsername, usernameEmail, usernameProblem } from '@/lib/phone'
import { takenUsernames, freeSuggestions, isDuplicateLogin } from '@/lib/username-server'
import { normalizeEmail, clientEmailProblem, clientEmailAllowed, passwordProblem, authErrorMessage } from '@/lib/login-rules'
import { GUARDIAN_RELATIONS } from '@/lib/guardian'
import { isDojo, studentLoginsOffered } from '@/lib/labels'
import { senseiLimit, senseiLimitMessage } from '@/lib/features'
import { ptLimitMessage, ptLimitReached, isPtLimitError } from '@/lib/pt-limit'
import { checkPlacement } from '@/lib/placement-server'
import { gradingOn, validIsoDate } from '@/lib/belts'
import { checkBelt, addGradeHistory } from '@/lib/belts-server'
import { dobProblem, joinedProblem, leftProblem, latestTodayIso, yearsBetween } from '@/lib/member-dates'
import { FORM_HANDLED, claimForm, releaseForm, linkForm } from '@/lib/join-claim'
import { randomUUID, randomBytes } from 'crypto'

export async function POST(request: Request) {
  const supabaseAdmin = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SECRET_KEY!,
    {
      auth: {
        autoRefreshToken: false,
        persistSession: false
      }
    }
  )

const body = await request.json()
const { full_name, company_id, role, phone, trainer_name, diet_plan, client_type, primary_coach_id, country, currency } = body
// Client without a login (no_login: true): a placeholder nobody can sign in with, made here (lib/phone.ts NO_LOGIN_DOMAIN)
const noLogin = body.no_login === true && role === 'client'
// Parent / guardian (clients only; sent only once db/2026-11-03-guardian.md has run). A child with no phone of their own
// gets a generated login (lib/phone.ts generatedStudentLogin): the parent's phone is never a login, so siblings can share it.
const hasGuardianFields = role === 'client' && ('guardian_phone' in body || 'guardian_name' in body || 'guardian_relation' in body)
const childNoPhone = noLogin && hasGuardianFields && !!body.guardian_phone && !phone
// Username login (clients): the login email is built here from the username (lib/phone.ts usernameEmail), never sent
const username = role === 'client' && !noLogin && typeof body.username === 'string' && body.username.trim() ? normalizeUsername(body.username) : null
// Typed email (trimmed, lowercased): a client email login (checked below: lib/login-rules.ts) or a staff login from staffLogin
const emailLogin = !childNoPhone && !noLogin && !username
const email: string = childNoPhone ? generatedStudentLogin() : noLogin ? `client-${randomUUID()}${NO_LOGIN_DOMAIN}` : username ? usernameEmail(username) : normalizeEmail(body.email)
const password: string = childNoPhone ? randomBytes(12).toString('base64url') : noLogin ? randomBytes(24).toString('base64url') : body.password

  // Super admin can create any login. Gym staff can only add clients and coaches to their own gym.
  // Coaches don't count toward client_limit (that count filters role = 'client').
  const { caller, error: callerError } = await getCaller(STAFF)
  if (callerError) return callerError
  // The owner also adds managers (role 'partner', 8 Dec, #125); a manager never adds managers
  const staffAllowed = caller.role === 'company_admin' ? ['client', 'coach', 'partner'] : ['client', 'coach']
  if (caller.role !== 'super_admin' && (!staffAllowed.includes(role) || company_id !== caller.companyId)) {
    return forbidden()
  }
  // A manager by their switches (lib/staff-permissions.ts)
  if (role === 'client' && !callerCan(caller, 'members')) return notPermitted('Adding members')
  if (role === 'coach' && !callerCan(caller, 'coaches')) return notPermitted('Managing coaches')
  // What a new manager may do: only sent once profiles.staff_permissions exists (the Managers section probes it)
  const staffPermissions = role === 'partner' && body.staff_permissions && typeof body.staff_permissions === 'object'
    ? normalizePermissions(body.staff_permissions) : null

  // Individual coach companies (companies.company_type = 'coach') have no coach or partner logins, for super admin too;
  // a solo dojo (coach company + martial arts) may have partner (manager) logins (managersAllowed).
  // select('*') so this still works before the company_type column exists (then every company is a gym).
  let coachCompany = false
  let companyRow: Record<string, unknown> | null = null
  if (company_id) {
    const { data: co } = await supabaseAdmin.from('companies').select('*').eq('id', company_id).maybeSingle()
    coachCompany = isCoachCompany(co)
    companyRow = co
  }

  // Martial arts (dojos, solo masters): students never get a login (13 Dec, lib/labels.ts studentLoginsOffered).
  // The Add form sends no_login; a username / email / password sent anyway is refused.
  if (role === 'client' && !noLogin && !studentLoginsOffered(companyRow?.business_type as string | null)) {
    return NextResponse.json({ error: 'Students of a martial arts school are added without a login.' }, { status: 400 })
  }
  // Login rules, checked here whatever the form sent (lib/login-rules.ts). Every login with a typed password: at least 6.
  if (!noLogin) {
    const badPassword = passwordProblem(password)
    if (badPassword) return NextResponse.json({ error: badPassword }, { status: 400 })
  }
  // Client email login: only like the Add form allows it (no username, client's country not India), a real email,
  // never one of our own domains (getcoachboard.in and its subdomains are built by the server only).
  // Staff (owner / partner / coach) keep their logins from staffLogin, incl. phone logins on getcoachboard.in.
  if (role === 'client' && emailLogin) {
    if (!clientEmailAllowed(country, companyRow?.country)) {
      return NextResponse.json({ error: 'Clients in India log in with a username. Give a username, or add them without a login' }, { status: 400 })
    }
    const badEmail = clientEmailProblem(email)
    if (badEmail) return NextResponse.json({ error: badEmail }, { status: 400 })
  }
  if (role !== 'client' && !email) {
    return NextResponse.json({ error: 'Enter a phone number or email to log in with' }, { status: 400 })
  }
  // Username: same rules as the form (usernameProblem), checked before anything else is looked at
  if (username) {
    const problem = usernameProblem(username)
    if (problem) return NextResponse.json({ error: problem }, { status: 400 })
  }

  // Client's own country / currency (multi-country gyms, db/2026-11-01-multi-country.md). Sent only once that SQL has run.
  // The currency must be one the gym allows (companies.allowed_currencies, set by super admin).
  const clientPlace: { country?: string; currency?: string } = {}
  if (role === 'client' && (country || currency)) {
    if (country && !COUNTRIES.some(c => c.code === country)) {
      return NextResponse.json({ error: 'Unknown country' }, { status: 400 })
    }
    const allowed = Array.isArray(companyRow?.allowed_currencies) ? (companyRow!.allowed_currencies as string[]) : null
    if (currency && (!allowed || !allowed.includes(currency))) {
      return NextResponse.json({ error: `This gym doesn't take payments in ${currency}` }, { status: 400 })
    }
    if (country) clientPlace.country = country
    if (currency) clientPlace.currency = currency
  }
  // Parent phone: validated here too (same rule as the form, lib/phone.ts), saved like phone (+<code><digits>)
  const guardian: { guardian_name?: string | null; guardian_phone?: string | null; guardian_relation?: string | null } = {}
  if (hasGuardianFields) {
    const rawParent = typeof body.guardian_phone === 'string' ? body.guardian_phone.trim() : ''
    let parentPhone: string | null = null
    if (rawParent) {
      const parts = splitE164(rawParent, (companyRow?.country as string | null) ?? 'IN')
      if (!parts) return NextResponse.json({ error: 'Enter a valid parent phone number' }, { status: 400 })
      parentPhone = toE164(parts.country, parts.local)
    }
    const relation = typeof body.guardian_relation === 'string' ? body.guardian_relation.trim() : ''
    if (relation && !(GUARDIAN_RELATIONS as readonly string[]).includes(relation)) {
      return NextResponse.json({ error: 'Relation must be Mother, Father or Guardian' }, { status: 400 })
    }
    guardian.guardian_name = typeof body.guardian_name === 'string' && body.guardian_name.trim() ? body.guardian_name.trim() : null
    guardian.guardian_phone = parentPhone
    guardian.guardian_relation = relation || null
  }
  // Short profile entered on the Add form (dojos: age, gender, medical conditions on one screen). Clients only, only when sent.
  const clientBasics: { age?: number | null; gender?: string | null; medical_conditions?: string | null } = {}
  if (role === 'client') {
    if ('age' in body) {
      const age = body.age === null || body.age === '' ? null : Number(body.age)
      if (age !== null && (!Number.isInteger(age) || age < 1 || age > 120)) {
        return NextResponse.json({ error: 'Enter an age between 1 and 120' }, { status: 400 })
      }
      clientBasics.age = age
    }
    if ('gender' in body) {
      const gender = typeof body.gender === 'string' ? body.gender.trim() : ''
      if (gender && !['Male', 'Female', 'Other'].includes(gender)) return NextResponse.json({ error: 'Unknown gender' }, { status: 400 })
      clientBasics.gender = gender || null
    }
    if ('medical_conditions' in body) {
      clientBasics.medical_conditions = typeof body.medical_conditions === 'string' && body.medical_conditions.trim() ? body.medical_conditions.trim() : null
    }
  }
  // Joined on / date of birth / past member (supabase/migrations/20261207120000_joined_dob_left.sql, lib/member-dates.ts).
  // Only once the columns exist (probe); before that these fields are ignored and nothing is required, as before.
  // Dojos: date of birth required. Past member: Joined on + Left on required, created archived, no limit checks.
  const dates: { joined_on?: string | null; date_of_birth?: string | null; left_on?: string | null; archived_at?: string } = {}
  let past = false
  if (role === 'client') {
    const { error: datesProbe } = await supabaseAdmin.from('profiles').select('date_of_birth').limit(1)
    if (!datesProbe) {
      // Not in the future anywhere in the world (the server runs in UTC); the form checks with the device's date
      const today = latestTodayIso()
      const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : null)
      const dob = str(body.date_of_birth), joined = str(body.joined_on), left = str(body.left_on)
      past = body.past === true
      const problem = dobProblem(dob, today, isDojo(companyRow?.business_type as string | null))
        || (past && !joined ? 'Enter the date they joined' : null)
        || joinedProblem(joined, today)
        || leftProblem(left, joined, today, past)
      if (problem) return NextResponse.json({ error: problem }, { status: 400 })
      dates.joined_on = joined
      dates.date_of_birth = dob
      if (past) { dates.left_on = left; dates.archived_at = new Date().toISOString() }
      // Age saved from the date of birth too, so older code paths still have a value (always read through ageOf)
      if (dob) clientBasics.age = yearsBetween(dob, new Date().toISOString().slice(0, 10))
    } else if (body.past === true) {
      return NextResponse.json({ error: 'Past members can be added once the database update has run' }, { status: 400 })
    }
  }
  // Branch and home batch (dojos, db/2026-11-03-branches-batches.md; sent only once those tables exist).
  // Both must belong to this gym, and the batch to the branch; a batch alone sets its branch.
  const placement: { branch_id?: string | null; batch_id?: string | null } = {}
  if (role === 'client' && ('branch_id' in body || 'batch_id' in body)) {
    const placed = await checkPlacement(supabaseAdmin, company_id, body.branch_id || null, body.batch_id || null)
    if ('error' in placed) return NextResponse.json({ error: placed.error }, { status: 400 })
    Object.assign(placement, placed)
  }
  // Belt (dojos with Grading on, lib/belts.ts): the student's belt when they join + since when; history row 'joined' below
  const belt: { current_rank_id?: string; rank_achieved_on?: string | null } = {}
  if (role === 'client' && body.current_rank_id) {
    if (!gradingOn(companyRow as { grading_enabled?: boolean | null } | null)) {
      return NextResponse.json({ error: 'Grading is off for this gym' }, { status: 400 })
    }
    const ok = await checkBelt(supabaseAdmin, company_id, String(body.current_rank_id))
    if ('error' in ok) return NextResponse.json({ error: ok.error }, { status: 400 })
    if (body.rank_achieved_on && !validIsoDate(body.rank_achieved_on)) {
      return NextResponse.json({ error: 'Enter a valid "Belt since" date' }, { status: 400 })
    }
    belt.current_rank_id = String(body.current_rank_id)
    belt.rank_achieved_on = body.rank_achieved_on || null
  }
  // Username: same rules as the form, and free across every gym (Supabase Auth's unique email is the final check below)
  if (username) {
    if ((await takenUsernames(supabaseAdmin, [username])).has(username)) {
      return NextResponse.json({ error: `Username ${username} is taken`, suggestions: await freeSuggestions(supabaseAdmin, username, full_name || '') }, { status: 409 })
    }
  }
  // A solo dojo (individual karate master, 12 Dec) may have managers, never senseis
  // ... and senseis only with Super Admin's Sensei logins switch on (coachLoginsAllowed)
  if (coachCompany && ((role === 'coach' && !coachLoginsAllowed(companyRow)) || (role === 'partner' && !managersAllowed(companyRow)))) {
    return NextResponse.json({ error: isSoloDojo(companyRow) ? SOLO_DOJO_NO_SENSEI : COACH_COMPANY_NO_STAFF }, { status: 400 })
  }

  // Coach for a client (PT: primary coach; regular member: optional trainer): null or an active coach of the same gym,
  // picked from the dropdown. Never set for an individual coach company.
  const primaryCoachId: string | null = coachLoginsAllowed(companyRow) && role === 'client' && primary_coach_id ? primary_coach_id : null
  const badCoach = await checkPrimaryCoach(company_id, primaryCoachId)
  if (badCoach) return badCoach

  // Client limit (companies.client_limit, set by super admin; 50 if empty, same as the dashboard): active clients only.
  // Checked here too so a direct API call can't go past it. A past member is created archived: not counted.
  if (role === 'client' && caller.role !== 'super_admin' && !past) {
    const [{ data: company }, { count }] = await Promise.all([
      supabaseAdmin.from('companies').select('client_limit').eq('id', company_id).single(),
      supabaseAdmin.from('profiles').select('id', { count: 'exact', head: true })
        .eq('company_id', company_id).eq('role', 'client').is('archived_at', null),
    ])
    const limit = company?.client_limit || 50
    if ((count ?? 0) >= limit) {
      return NextResponse.json({ error: `Client limit reached (${limit}). Contact CoachBoard to increase your limit.` }, { status: 400 })
    }
  }

  // PT limit (companies.pt_limit, empty = no limit; lib/pt-limit.ts): checked before the login is made. The database
  // trigger enforce_pt_limit refuses it too, for everyone including super admin (raise the limit instead).
  const finalClientType = role === 'client' && isDojo(companyRow?.business_type as string | null) ? 'pt' : client_type || 'member'
  if (role === 'client' && finalClientType === 'pt' && companyRow?.pt_limit != null && !past) {
    const { count } = await supabaseAdmin.from('profiles').select('id', { count: 'exact', head: true })
      .eq('company_id', company_id).eq('role', 'client').eq('client_type', 'pt').is('archived_at', null)
    const limit = Number(companyRow.pt_limit)
    if (ptLimitReached(limit, count ?? 0)) {
      return NextResponse.json({ error: ptLimitMessage(limit) }, { status: 400 })
    }
  }

  // Sensei / coach logins are capped by the plan (companies.sensei_limit, null = no limit; v3 13 Dec), for super
  // admin too. The database trigger enforce_sensei_limit refuses it as well; checked here first so no Auth user is
  // made for a login that can't be saved.
  if (role === 'coach') {
    const limit = senseiLimit(companyRow)
    if (limit != null) {
      const { count } = await supabaseAdmin.from('profiles').select('id', { count: 'exact', head: true })
        .eq('company_id', company_id).eq('role', 'coach').is('archived_at', null)
      if ((count ?? 0) >= limit) return NextResponse.json({ error: senseiLimitMessage(limit) }, { status: 400 })
    }
  }

  // Owner-level partner logins are capped per company (companies.partner_limit, default 2), for super admin too
  if (role === 'partner') {
    const [{ data: company }, { count }] = await Promise.all([
      supabaseAdmin.from('companies').select('*').eq('id', company_id).single(),
      supabaseAdmin.from('profiles').select('id', { count: 'exact', head: true })
        .eq('company_id', company_id).eq('role', 'partner').is('archived_at', null),
    ])
    const limit = company?.partner_limit ?? 2
    if ((count ?? 0) >= limit) {
      return NextResponse.json({ error: `${partnerWord(company)} limit reached (${limit}). Contact CoachBoard to add more.` }, { status: 400 })
    }
  }

  // Approving a parent's form (ROADMAP #146): claimed here, after every other check and before anything is made
  const formId = role === 'client' && typeof body.join_request_id === 'string' && /^[0-9a-f-]{36}$/i.test(body.join_request_id) ? body.join_request_id : null
  if (formId) {
    const claimed = await claimForm(supabaseAdmin, formId, company_id, caller.userId)
    if (claimed === 'handled') return NextResponse.json({ error: FORM_HANDLED }, { status: 409 })
    if (claimed === 'failed') return NextResponse.json({ error: "Couldn't open the parent's form. Please try again" }, { status: 400 })
  }

  const { data: authData, error: authError } = await supabaseAdmin.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
    user_metadata: { full_name }
  })

  if (authError) {
    if (formId) await releaseForm(supabaseAdmin, formId)
    if (username && isDuplicateLogin(authError.message)) {
      return NextResponse.json({ error: `Username ${username} is taken`, suggestions: await freeSuggestions(supabaseAdmin, username, full_name || '') }, { status: 409 })
    }
    console.error('create-user auth error:', authError.message)
    return NextResponse.json({ error: authErrorMessage(authError.message) }, { status: 400 })
  }

const { error: profileError } = await supabaseAdmin.from('profiles').insert({
  id: authData.user.id,
  company_id,
  full_name,
  email,
  role,
  phone: phone || null,
  trainer_name: trainer_name || null,
  diet_plan: diet_plan || null,
  // Dojo (business type martial_arts): every student is a PT client, so senseis see them and progress can be shared
  client_type: finalClientType,
  ...clientPlace,
  ...guardian,
  ...clientBasics,
  ...dates,
  ...placement,
  ...belt,
  ...(primaryCoachId ? { primary_coach_id: primaryCoachId } : {}),
  ...(staffPermissions ? { staff_permissions: staffPermissions } : {}),
  // Self-training member (24 Nov, supabase/migrations/20261124120000_self_training_flag.sql): only sent by the app
  // once the column exists; never for PT clients or dojo students
  ...(role === 'client' && body.self_training === true && (client_type || 'member') !== 'pt'
    && !isDojo(companyRow?.business_type as string | null) ? { self_training: true } : {}),
})

  if (profileError) {
    await supabaseAdmin.auth.admin.deleteUser(authData.user.id)
    if (formId) await releaseForm(supabaseAdmin, formId)
    console.error('create-user profile error:', profileError.message)
    // Refused by the PT limit trigger (two adds at once): its own message
    if (isPtLimitError(profileError.message)) return NextResponse.json({ error: profileError.message }, { status: 400 })
    return NextResponse.json({ error: 'Couldn\'t save the profile. Check the details and try again' }, { status: 400 })
  }

  // The form is now this student's. If this fails it shows as waiting again, with "already in your list"
  const formLinked = !formId || await linkForm(supabaseAdmin, formId, authData.user.id)

  // Belt history: the first row ('joined'). The student is kept if this fails; the form says so
  if (belt.current_rank_id) {
    const historyError = await addGradeHistory(supabaseAdmin, {
      company_id, student_id: authData.user.id, rank_id: belt.current_rank_id,
      achieved_on: belt.rank_achieved_on ?? null, source: 'joined', created_by: caller.userId,
    })
    if (historyError) {
      console.error('Belt history insert error:', historyError)
      return NextResponse.json({ success: true, userId: authData.user.id, warning: "Belt saved, but its history row wasn't" })
    }
  }

  return NextResponse.json({ success: true, userId: authData.user.id,
    ...(formLinked ? {} : { warning: "The parent's form may still show as waiting: decline it there" }) })
}