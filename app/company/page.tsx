'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { rememberBranch, rememberedBranch } from '@/lib/branch-memory'
import { type AdherencePlan, type AdherenceSession, type Adherence, planAdherence, currentPlan, recentAdherence, pct, pctColor, withoutEarlyLinks } from '@/lib/adherence'
import { type TodaySession, missedAndDue, loggerOf, sessionsByLogger } from '@/lib/todays-sessions'
import { type ExercisesDone } from '@/lib/plan-structure'
import { thisWeekMonday } from '@/lib/calories'
import { activityText } from '@/lib/activities'
import { supabase } from '@/lib/supabase'
import { useRouter } from 'next/navigation'
import { formatMoney, formatMoneyExact, formatMoneyCompact, currencySymbol, groupByCurrency, formatMoneyByCurrency, normalizeCurrency, CURRENCIES } from '@/lib/currency'
import { type Country, COUNTRIES, normalizeCountry, formatDate, loginMethod, phonePlaceholder, daysUntil, localDateIso, parseDate } from '@/lib/locale'
import { paymentBanner } from '@/lib/subscription-payments'
import { type PhoneCountry, validLocalDigits, clientPhoneValue, displayPhone, splitE164, staffLogin, isPhoneLogin, phoneHint, shownEmail, normalizeUsername, usernameProblem, usernameEmail, usernameOf } from '@/lib/phone'
import UsernameField, { type UsernameStatus } from '@/app/username-field'
import CountryCodePicker from '@/app/country-code-picker'
import { isOpen, sourceLabel, leadSummary, type Lead, type LeadStatus, type LeadSummary } from '@/lib/leads'
import { isCovering } from '@/lib/coach-today'
import { isCoachCompany, noStaffCoaches, managersAllowed, ownerWord } from '@/lib/company-type'
import { staffHeader, staffSubline } from '@/lib/owner-name'
import { PhotoPicker, StaffAvatar } from '@/app/staff-photo'
import { memberWord, isDojo, staffWord, ptWord, studentLoginsOffered } from '@/lib/labels'
import { getClientSettings, TRAINING_TYPES, trainingFields, type TrainingType } from '@/lib/clientSettings'
import { ptLimitMessage, ptLimitReached, isPtLimitError } from '@/lib/pt-limit'
import { type BeltRank, BELT_RANK_COLUMNS, gradingOn, beltLabel, beltOptions, defaultBeltId, beltsById } from '@/lib/belts'
import { type StudentCertificate, certificateMatches, certificateSearchLine } from '@/lib/certificates'
import BeltChip from '@/app/belt-chip'
import { GUARDIAN_RELATIONS, reminderRecipient, reminderText, feeReminder } from '@/lib/guardian'
import { type Branch, type Batch, BRANCH_COLUMNS, homeBatchLine, sortBatches, batchWhen } from '@/lib/batches'
import { loadBatches } from '@/lib/batches-load'
import { loadMemberships, loadGymStatus } from '@/lib/memberships-load'
import { type AttendanceRow, ATTENDANCE_COLUMNS, batchesOn as batchesMeetingOn } from '@/lib/attendance'
import { latestMembership, daysLeft, membershipStatus, balanceRows, dueSiblings, planEndDate } from '@/lib/dojo-home'
import { type PayLine, type PayDraft, paidByPeriod, balancesOf, receivedIn, sumLines, monthSpan, paymentProblem, paymentPayload, payingTotal, defaultMode, parseAmount, periodLabel } from '@/lib/payments'
import { loadPayLines, recordPayment, usedReference, newRequestId } from '@/lib/payments-load'
import ReceiptSheet from '@/app/receipt-sheet'
import ReceiptSettings from '@/app/receipt-settings'
import { type ReceiptShare } from '@/lib/receipts'
import PaidSheet, { type PaidSheetFor } from '@/app/paid-sheet'
import PaymentFields, { type PaymentFieldsValue, UsedRefWarning, lastMode, rememberMode } from '@/app/payment-fields'
import BalanceList from '@/app/balance-list'
import FormAddedSheet from '@/app/form-added-sheet'
import { type JoinRequest, type LastAdded, JOIN_REQUEST_COLUMNS, TO_DECIDE, prefill, trainingText, addedMessage } from '@/lib/join-review'
import { localNow } from '@/lib/staff-attendance'
import { type MemberHold, loadHolds, openHoldOf, memberStatus, holdLength, expectedBackText } from '@/lib/holds'
import DojoHome from './dojo-home'
import ManagersSection from './managers-section'
import { staffCan, partnerWord, partnerWordPlural, type PermissionKey } from '@/lib/staff-permissions'
import { feesOn, senseiLimit, senseiSlotsLeft, senseiLimitMessage, type FeatureCompany } from '@/lib/features'
import { placesNotice } from '@/lib/billing-plans'
import { staffAttendanceOn } from '@/lib/staff-attendance'
import StaffCheckinCard from '@/app/staff-checkin-card'
import StaffTodayCard from '@/app/staff-today-card'
import { ageOf, ageText, dobProblem, joinedProblem, leftProblem, beltBeforeJoining, BELT_BEFORE_JOINING_NOTE } from '@/lib/member-dates'

type Membership = {
  id: string
  plan_type: string
  amount_paid: number
  start_date: string
  end_date: string
  created_at?: string
  currency?: string | null // the currency it was paid in (absent before db/2026-11-01-multi-country.md)
}

type Client = {
  id: string
  full_name: string
  email: string
  phone: string
  created_at: string
  client_type: string | null
  self_training?: boolean | null // supabase/migrations/20261124120000_self_training_flag.sql
  memberships: Membership[]
  archived_at: string | null
  primary_coach_id?: string | null
  country?: string | null  // client's own country / default currency (multi-country gyms)
  currency?: string | null
  // Parent / guardian (db/2026-11-03-guardian.md): undefined before that SQL runs
  guardian_name?: string | null
  guardian_phone?: string | null
  guardian_relation?: string | null
  // Branch and home batch (db/2026-11-03-branches-batches.md): undefined before that SQL runs
  branch_id?: string | null
  batch_id?: string | null
  // Current belt (belt grading, lib/belts.ts)
  current_rank_id?: string | null
  // Joined on / date of birth / left on (supabase/migrations/20261207120000_joined_dob_left.sql, lib/member-dates.ts)
  joined_on?: string | null
  date_of_birth?: string | null
  age?: number | null
  left_on?: string | null
}

// Coach logins (ROADMAP #40): PT clients and plans only. Off = archived_at set (never deleted).
type Coach = {
  id: string
  full_name: string
  phone: string | null
  email: string | null
  archived_at: string | null
  photo_url?: string | null   // sensei / coach photo (db/2026-12-07-staff-photos.md; read with * so it works before the SQL)
}

const AVATAR_COLORS = [
  'bg-red-500', 'bg-orange-500', 'bg-amber-500', 'bg-emerald-500',
  'bg-teal-500', 'bg-blue-500', 'bg-indigo-500', 'bg-violet-500', 'bg-pink-500'
]

function avatarColor(index: number) {
  return AVATAR_COLORS[index % AVATAR_COLORS.length]
}

function initials(name: string) {
  return name.split(' ').map(n => n[0]).join('').toUpperCase().slice(0, 2)
}

// latestMembership, daysLeft, membershipStatus: lib/dojo-home.ts (moved there unchanged, shared with the dojo home)

function elapsedPct(m: Membership): number {
  const total = new Date(m.end_date).getTime() - new Date(m.start_date).getTime()
  const elapsed = Date.now() - new Date(m.start_date).getTime()
  return Math.min(Math.max((elapsed / total) * 100, 0), 100)
}

function fmtDate(d: string, country: Country | null) {
  return formatDate(d, country, 'dayMonth')
}

// The Add Member form, empty. With its end date: the page only works it out when the plan or the start date changes,
// so a form emptied for the next member would have none ("Pick the start date", 28 Dec)
const blankClient = () => ({
  full_name: '', email: '', password: '', phone: '', trainer_name: '', diet_plan: '', username: '',
  plan_type: '1 Month', amount_paid: '',
  start_date: new Date().toISOString().split('T')[0], end_date: planEndDate(new Date().toISOString(), '1 Month'),
  client_type: 'member', primary_coach_id: '',
  // Gyms with self-training on: '' until the owner picks PT / Self-training / Membership only (required)
  training: '' as '' | TrainingType,
  // Multi-country only: the client's country, the phone's country code and the payment currency ('' = home / base)
  country: '', phone_country: '', currency: '',
  // Child with a parent (guardian columns only). child null = the default: ticked for a dojo (martial arts), else not
  child: null as boolean | null, guardian_name: '', guardian_phone: '', guardian_phone_country: '', guardian_relation: 'Mother',
  // Dojo: the short profile on the same screen (age, gender, medical conditions)
  age: '', gender: '', medical_conditions: '',
  // Dojo with branches & batches: branch and home batch ('' = none)
  branch_id: '', batch_id: '',
  // Belt grading on: belt ('' = the first belt, White) and since when (null = the membership start date)
  rank_id: '', belt_since: null as string | null,
  // Joined on / date of birth / past member (once db 20261207120000 has run). joined_on null = the start date
  joined_on: null as string | null, date_of_birth: '', past: false, left_on: '',
})

// Gym owners don't edit the logo link; super admin uploads it (lib/branding-upload.ts).
const SHOW_LOGO_URL_SETTING = false
// Gym home → Training today card: the open tab (8 Dec)
type TrainingView = 'today' | 'week' | 'coaches' | 'attention'

export default function CompanyAdminPage() {
  const router = useRouter()
  const [clients, setClients] = useState<Client[]>([])
  const [loading, setLoading] = useState(true)
  const [companyId, setCompanyId] = useState<string | null>(null)
  const [companyName, setCompanyName] = useState('')
  // companies.upi_id (super admin sets it): adds the UPI lines to the dojo fee reminder
  const [upiId, setUpiId] = useState('')
  // Individual coach company (company_type = 'coach'): no coaches, coach assignment or "logged by" names
  const [coachCompany, setCoachCompany] = useState(false)
  // companies.business_type (super admin): martial_arts = a dojo, "Students" instead of "Members" (lib/labels.ts)
  const [businessType, setBusinessType] = useState<string | null>(null)
  const mw = memberWord(businessType)
  // Dojo: "Sensei" for coach logins, every student is a PT client (no PT checkbox / badges), no exercise list
  const sw = staffWord(businessType)
  const dojo = isDojo(businessType)
  // The guardian columns exist on profiles (db/2026-11-03-guardian.md): only then the parent fields show and are sent
  const [guardianColumns, setGuardianColumns] = useState(false)
  // Self-training (24 Nov): the gym has the switch on (Super Admin → Client app setup), and profiles.self_training
  // exists (supabase/migrations/20261124120000_self_training_flag.sql). Then Add member asks PT / Self-training / Membership only.
  const [selfTrainingGym, setSelfTrainingGym] = useState(false)
  const [selfColumn, setSelfColumn] = useState(false)
  // profiles.joined_on / date_of_birth / left_on exist (probe below); false = the form as before
  const [datesColumns, setDatesColumns] = useState(false)
  // Branches & batches (dojos, db/2026-11-03-branches-batches.md): on once the tables exist. 'all' | branch id | 'none'
  const [batchesOn, setBatchesOn] = useState(false)
  const [branchList, setBranchList] = useState<Branch[]>([])
  const [batchList, setBatchList] = useState<Batch[]>([])
  const [branchFilter, setBranchFilter] = useState<string>('all')
  // Dojo attendance (#78): today's present rows; null = attendance not set up yet (then sessions as before)
  const [attToday, setAttToday] = useState<AttendanceRow[] | null>(null)
  // Dojo: branches / batches / attendance have been asked for (until then a skeleton, not the gym dashboard)
  const [batchesChecked, setBatchesChecked] = useState(false)
  // profiles.role of the person logged in (company_admin = Owner, partner = Partner): shown on the dojo home
  const [myRole, setMyRole] = useState<string | null>(null)
  // Manager switches (profiles.staff_permissions, lib/staff-permissions.ts; 8 Dec #125). The owner has everything;
  // a manager (role partner) has what the owner allowed. The database enforces the same switches.
  const [myPerms, setMyPerms] = useState<unknown>(null)
  const can = (key: PermissionKey) => staffCan(myRole, myPerms, key)
  // Fees switch (companies.fees_enabled, lib/features.ts; 13 Dec plans and tiers). Off = no fee status, fee screens,
  // fee columns or reminders: everyone not on hold is Active. canFees = fees on and this login may see money.
  const [fees, setFees] = useState(true)
  const feesRef = useRef(true)
  const canFees = fees && can('money')
  // Memberships with amounts (money on) or plan + dates only from rpc('gym_membership_status') (money off)
  const moneyRef = useRef(true)
  // The gym's word for a manager (companies.partner_word, super admin) and how many it may have (partner_limit)
  const [managerWord, setManagerWord] = useState({ one: 'Partner', many: 'Partners' })
  const [partnerLimit, setPartnerLimit] = useState(2)
  // Plan's sensei / coach login limit (v3, companies.sensei_limit; null = no limit)
  const [senseiCap, setSenseiCap] = useState<number | null>(null)
  // Manager logins allowed here (gyms; a solo dojo too, 12 Dec) and the owner's title ("Owner" / "Master" / owner_word)
  const [managersOk, setManagersOk] = useState(false)
  const [ownerTitle, setOwnerTitle] = useState('Owner')
  // An individual coach / master company (one person): the header leaves the company name off when it repeats theirs
  const [soloOwnerCompany, setSoloOwnerCompany] = useState(false)
  // full_name of the person logged in (2 Dec): the header reads "Anand · Owner" so a shared phone shows whose login it is
  const [myName, setMyName] = useState('')
  // Own photo (owner / partner; lib/staff-photo.ts). photosOn = the gym's Staff photos switch is on and photo_url exists
  const [myId, setMyId] = useState('')
  // Staff attendance (20 Dec, #137): super admin switch companies.staff_attendance_enabled (missing column = off)
  const [staffAttOn, setStaffAttOn] = useState(false)
  const [myPhoto, setMyPhoto] = useState<string | null>(null)
  const [photosOn, setPhotosOn] = useState(false)
  // Belt grading (companies.grading_enabled, super admin; lib/belts.ts): the gym's belts. Empty = off (Belt fields hidden)
  const [beltRanks, setBeltRanks] = useState<BeltRank[]>([])
  const beltsOn = beltRanks.length > 0
  const beltById = useMemo(() => beltsById(beltRanks), [beltRanks])
  // Certificate numbers of the gym (lib/certificates.ts): the student search also finds an exact number. [] = none / no table
  type CertHit = Pick<StudentCertificate, 'id' | 'student_id' | 'certificate_no' | 'from_belt' | 'to_belt' | 'issued_on'>
  const [gymCerts, setGymCerts] = useState<CertHit[]>([])
  const [currency, setCurrency] = useState<string | null>(null)
  const [country, setCountry] = useState<Country | null>(null)
  // Multi-country gyms (super admin switch): clients have their own country / currency, payments any allowed currency.
  // Off (or before db/2026-11-01-multi-country.md runs): no new fields anywhere.
  const [multiCountry, setMultiCountry] = useState(false)
  const [allowedCurrencies, setAllowedCurrencies] = useState<string[]>([])
  // The multi-country columns exist: memberships get a currency
  const [currencyColumns, setCurrencyColumns] = useState(false)
  const [toast, setToast] = useState<{ text: string; kind: 'success' | 'error' } | null>(null)
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const showToast = (text: string, kind: 'success' | 'error' = 'success') => {
    if (toastTimer.current) clearTimeout(toastTimer.current)
    setToast({ text, kind })
    toastTimer.current = setTimeout(() => setToast(null), 3000)
  }
  const [clientLimit, setClientLimit] = useState<number>(50)
  const [ptLimit, setPtLimit] = useState<number | null>(null)
  const [trialInfo, setTrialInfo] = useState<{ trial_end: string; is_active: boolean; is_trial: boolean } | null>(null)
  // Last day covered by a CoachBoard payment (db/2026-12-06-subscription-payments.md); null = none / table not there yet
  const [paidUntilDate, setPaidUntilDate] = useState<string | null>(null)
  const [showForm, setShowForm] = useState(false)
  const [newClient, setNewClient] = useState(blankClient)
  // "Convert to member" from the Leads page (/company?fromLead=<id>): the enquiry the Add Member form was prefilled from
  const [fromLead, setFromLead] = useState<{ id: string; name: string; source: string | null } | null>(null)
  // A parent's form being approved (/company?fromForm=<id> from the Parent form page, #146), and the sheet after it
  const [fromForm, setFromForm] = useState<{ id: string; says: string; batchUnknown: boolean; beltUnknown: boolean; usedLast: string[] } | null>(null)
  const [formAdded, setFormAdded] = useState<{ name: string; note: string; url: string; hasNumber: boolean; left: number | null } | null>(null)
  const [formsWaiting, setFormsWaiting] = useState(0)
  // Payment on the Add form (Payments v1, #139). paying null = the full amount
  const [addPay, setAddPay] = useState<PaymentFieldsValue & { notPaid: boolean; paying: string | null }>({ notPaid: false, paying: null, paidOn: '', mode: '', ref: '' })
  const [addRefUsed, setAddRefUsed] = useState<{ receipt_no: string; issued_on: string } | null>(null)
  // Money received (receipts that aren't void, people archived later included); null = not loaded, or no money switch
  const [payments, setPayments] = useState<PayLine[] | null>(null)
  const [paidTarget, setPaidTarget] = useState<PaidSheetFor | null>(null)
  const [receipt, setReceipt] = useState<{ share: ReceiptShare; title: string } | null>(null) // just saved: send it
  const closeReceipt = useCallback(() => setReceipt(null), [])
  const [saving, setSaving] = useState(false)
  const [message, setMessage] = useState('')
  const [showSettings, setShowSettings] = useState(false)
  const [passwordData, setPasswordData] = useState({ newPassword: '', confirmPassword: '' })
  const [passwordMessage, setPasswordMessage] = useState('')
  const [logoUrl, setLogoUrl] = useState('')
  const [logoSaved, setLogoSaved] = useState(false)
  const [activeFilter, setActiveFilter] = useState<'all' | 'active' | 'expiring' | 'expired' | 'on_hold' | 'archived'>('all')
  // Open holds by member (member_holds, lib/holds.ts); null = table not there yet (no On hold tab / card)
  const [holdMap, setHoldMap] = useState<Record<string, MemberHold> | null>(null)
  const [allHolds, setAllHolds] = useState<Record<string, MemberHold[]> | null>(null)   // every hold (Not seen skips hold days)
  const [archivedClients, setArchivedClients] = useState<Client[]>([])
  // Archived members load only when that tab is opened; the tab count comes from a cheap count query
  const [archivedCount, setArchivedCount] = useState(0)
  const archivedLoaded = useRef(false)
  // Row the coach just tapped: highlighted with "Opening…" while the client page loads
  const [openingClientId, setOpeningClientId] = useState<string | null>(null)
  const [showSettingsPasswords, setShowSettingsPasswords] = useState(false)
  const [showNewClientPassword, setShowNewClientPassword] = useState(false)
  // Add member: the username box's check (app/username-field.tsx)
  const [newUsernameStatus, setNewUsernameStatus] = useState<UsernameStatus>('empty')
  const [searchQuery, setSearchQuery] = useState('')
  const [showRevenueDrillIn, setShowRevenueDrillIn] = useState(false)
  const [showPlanBreakdown, setShowPlanBreakdown] = useState(false)
  // Gym home ⋯ menu (same pattern as the dojo home): links + the Manage area (Coaches, Managers, plan, Settings) at the bottom
  const [gymMenuOpen, setGymMenuOpen] = useState(false)
  const [gymManageOpen, setGymManageOpen] = useState(false)
  const gymMenuRef = useRef<HTMLDivElement | null>(null)
  useEffect(() => {
    if (!gymMenuOpen) return
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setGymMenuOpen(false) }
    window.addEventListener('keydown', onKey)
    gymMenuRef.current?.querySelector<HTMLElement>('button')?.focus()
    return () => window.removeEventListener('keydown', onKey)
  }, [gymMenuOpen])
  // Train module: PT clients' plans and plan-linked sessions from the last 4 weeks (for adherence)
  const [trainModule, setTrainModule] = useState(false)
  const [training, setTraining] = useState<{ plans: (AdherencePlan & { client_id: string })[]; sessions: AdherenceSession[] } | null>(null)
  // Today's sessions (#41): PT clients' sessions since this week's Monday, and the names of staff who logged them
  const [recent, setRecent] = useState<{ sessions: TodaySession[]; names: Record<string, string> } | null>(null)
  // Coach logins (#40): every coach of the gym, Off ones included (names stay on history)
  const [coaches, setCoaches] = useState<Coach[]>([])
  const [showCoaches, setShowCoaches] = useState(false)
  const [newCoach, setNewCoach] = useState<{ full_name: string; phone: string; email: string; password: string; phone_country: PhoneCountry | '' }>({ full_name: '', phone: '', email: '', password: '', phone_country: '' })
  // Coach being renamed / given a new phone (one at a time)
  const [editCoach, setEditCoach] = useState<{ id: string; full_name: string; phone: string; phoneLogin: boolean } | null>(null)
  const [savingEditCoach, setSavingEditCoach] = useState(false)
  // Coach whose password is being reset (one at a time)
  const [resetCoach, setResetCoach] = useState<{ id: string; password: string; saving: boolean; error: string } | null>(null)
  const [editCoachError, setEditCoachError] = useState('')
  const [savingCoach, setSavingCoach] = useState(false)
  const [coachMessage, setCoachMessage] = useState('')
  // Coach activity (#40): the coach tapped to filter the section (null = all coaches)
  const [activityCoach, setActivityCoach] = useState<string | null>(null)
  // Training today card (8 Dec): which tab is open (Coaches / Needs attention only for gyms with coach logins)
  const [trainingView, setTrainingView] = useState<TrainingView>('today')
  // Training card is collapsed by default (Coach assignments sits above it); the coach row opened in Coach assignments
  const [showTraining, setShowTraining] = useState(false)
  const [assignCoach, setAssignCoach] = useState<string | null>(null)
  const [confirmBox, setConfirmBox] = useState<{ title: string; body: string; action: string; onConfirm: () => void } | null>(null)
  // Leads card (#52): numbers from open leads + leads touched this month / added this week; rows = 0 → slim "Track enquiries" card
  const [leadStats, setLeadStats] = useState<{ summary: LeadSummary; rows: number } | null>(null)

  useEffect(() => { initialize() }, [])

  // Auto-calculate end date when plan type or start date changes
  useEffect(() => {
    if (!newClient.start_date) return
    const start = new Date(newClient.start_date)
    const end = new Date(start)
    if (newClient.plan_type === '1 Month') end.setMonth(end.getMonth() + 1)
    else if (newClient.plan_type === '3 Months') end.setMonth(end.getMonth() + 3)
    else if (newClient.plan_type === '6 Months') end.setMonth(end.getMonth() + 6)
    else if (newClient.plan_type === '1 Year') end.setFullYear(end.getFullYear() + 1)
    setNewClient(prev => ({ ...prev, end_date: end.toISOString().split('T')[0] }))
  }, [newClient.plan_type, newClient.start_date])

  const initialize = async () => {
    // getSession reads the saved login locally (the proxy already verified it with Supabase)
    const { data: { session } } = await supabase.auth.getSession()
    const user = session?.user
    if (!user) { router.push('/login'); return }

    // Profile + company in one request
    const { data: profile } = await supabase
      .from('profiles')
      // * and companies(*) so new columns (company_type, staff_permissions, partner_word) are read without breaking
      // before their SQL runs
      .select('*, companies:company_id(*)')
      .eq('id', user.id)
      .single()

    if (!profile?.company_id) { router.push('/login'); return }

    setCompanyId(profile.company_id)
    setMyRole((profile as { role?: string | null }).role ?? null)
    const perms = (profile as { staff_permissions?: unknown }).staff_permissions ?? null
    setMyPerms(perms)
    const myRoleNow = (profile as { role?: string | null }).role ?? null
    moneyRef.current = staffCan(myRoleNow, perms, 'money')
    feesRef.current = feesOn((profile as { companies?: FeatureCompany }).companies)
    setFees(feesRef.current)
    const companyWords = (profile as { companies?: { partner_word?: string | null; partner_limit?: number | null; owner_word?: string | null; company_type?: string | null; business_type?: string | null } | null }).companies
    setManagerWord({ one: partnerWord(companyWords), many: partnerWordPlural(companyWords) })
    // Partner limit 0 (super admin) = no managers: the section is hidden unless manager logins still exist
    // (kept so the owner can still turn them off; turned-off ones count too, so they can be seen)
    const managersAllowedHere = managersAllowed(companyWords)
    if (managersAllowedHere && (companyWords?.partner_limit ?? 2) <= 0) {
      setManagersOk(false)
      supabase.from('profiles').select('id', { count: 'exact', head: true })
        .eq('company_id', profile.company_id).eq('role', 'partner')
        .then(({ count, error }) => { if (!error && (count ?? 0) > 0) setManagersOk(true) })
    } else setManagersOk(managersAllowedHere)
    setOwnerTitle(ownerWord(companyWords))
    setStaffAttOn(staffAttendanceOn((profile as { companies?: { staff_attendance_enabled?: boolean | null } | null }).companies))
    setPartnerLimit(companyWords?.partner_limit ?? 2)
    setSenseiCap(senseiLimit(profile.companies as FeatureCompany))
    setMyName(((profile as { full_name?: string | null }).full_name || '').trim())
    setMyId(user.id)
    // Staff photos: only with the gym's Staff photos switch on (super admin) and the photo_url column there (an error = not yet)
    if ((profile.companies as { staff_photos_enabled?: boolean | null } | null)?.staff_photos_enabled) supabase.from('profiles').select('photo_url').eq('id', user.id).maybeSingle().then(({ data, error }) => {
      if (error) return
      setPhotosOn(true)
      setMyPhoto((data as { photo_url?: string | null } | null)?.photo_url ?? null)
    })
    // Start loading members straight away, in parallel with setting up the header
    fetchClients(profile.company_id)
    if (staffCan(myRoleNow, perms, 'leads')) fetchLeadStats(profile.company_id)
    fetchCoaches(profile.company_id)
    // CoachBoard payments: only the latest period end, for the Plan card. An error = table not there yet: no line
    // (a manager without money: the database gives none, so nothing is asked)
    if (moneyRef.current) supabase.from('subscription_payments').select('period_end').eq('company_id', profile.company_id)
      .is('voided_at', null).order('period_end', { ascending: false }).limit(1)
      .then(({ data, error }) => { if (!error) setPaidUntilDate((data?.[0] as { period_end?: string } | undefined)?.period_end ?? null) })
    // Do the guardian columns exist yet? A column error before db/2026-11-03-guardian.md runs (then the fields stay hidden)
    const guardianProbe = supabase.from('profiles').select('guardian_phone').limit(1)
      .then(({ error }) => { setGuardianColumns(!error); return !error })
    supabase.from('profiles').select('self_training').limit(1).then(({ error }) => setSelfColumn(!error))
    // Joined on / date of birth / left on columns (supabase/migrations/20261207120000_joined_dob_left.sql)
    supabase.from('profiles').select('date_of_birth').limit(1).then(({ error }) => setDatesColumns(!error))

    type CompanyRow = {
      name: string | null; logo_url: string | null; trial_end: string | null; is_active: boolean | null
      client_limit: number | null; is_trial: boolean | null; pt_limit: number | null
      currency: string | null; country: string | null; client_module_enabled: boolean | null
      company_type?: string | null
      business_type?: string | null
      sensei_logins_enabled?: boolean | null // supabase/migrations/20261212130000_sensei_logins.sql
      multi_country_enabled?: boolean | null; allowed_currencies?: string[] | null // db/2026-11-01-multi-country.md
      upi_id?: string | null // db/2026-11-07-upi-id.md
      grading_enabled?: boolean | null // supabase/migrations/20261110120000_belt_grading.sql
    }
    const company = (profile as unknown as { companies: CompanyRow | null }).companies

    setCompanyName(company?.name || '')
    setUpiId(company?.upi_id || '')
    // One teacher, no coach staff (an individual coach; a solo dojo unless Sensei logins is on): no Coaches section,
    // coach picker or "by Coach X". A solo dojo with senseis behaves like a dojo here.
    setCoachCompany(noStaffCoaches(company))
    // Individual coaches train nearly every client: Add member starts with PT ticked (can be unticked)
    setSoloOwnerCompany(isCoachCompany(company))
    if (isCoachCompany(company)) setNewClient(n => ({ ...n, client_type: 'pt' }))
    setBusinessType(company?.business_type ?? null)
    const batchesLoad = isDojo(company?.business_type) ? fetchBatches(profile.company_id) : null
    const ranksLoad = gradingOn(company) ? fetchBeltRanks(profile.company_id) : null
    // Parents' forms to check (#146). An error = the table isn't there yet = nothing shown
    if (isDojo(company?.business_type) && staffCan(myRoleNow, perms, 'members')) {
      supabase.from('join_requests').select('id', { count: 'exact', head: true }).eq('company_id', profile.company_id).or(TO_DECIDE)
        .then(({ count, error }) => { if (!error) setFormsWaiting(count ?? 0) })
      const fromFormId = new URLSearchParams(window.location.search).get('fromForm')
      if (fromFormId) openFromForm(fromFormId, profile.company_id, normalizeCountry(company?.country), batchesLoad, ranksLoad)
    }
    const fromLeadId = new URLSearchParams(window.location.search).get('fromLead')
    if (fromLeadId) openFromLead(fromLeadId, isDojo(company?.business_type), guardianProbe, isCoachCompany(company))
    setTrainModule(!!company?.client_module_enabled)
    setSelfTrainingGym(getClientSettings(company).self_training_enabled && !isDojo(company?.business_type))
    setCurrency(company?.currency || 'INR')
    setCountry(normalizeCountry(company?.country))
    setCurrencyColumns(!!company && 'allowed_currencies' in company)
    setMultiCountry(!!company?.multi_country_enabled)
    setAllowedCurrencies(company?.allowed_currencies?.length ? company.allowed_currencies : [company?.currency || 'INR'])
    setClientLimit(company?.client_limit || 50)
    setPtLimit(company?.pt_limit ?? null)
    setLogoUrl(company?.logo_url || '')
    setTrialInfo({
      // same values as before; the old untyped query passed these through as-is
      trial_end: company?.trial_end as string,
      is_active: company?.is_active as boolean,
      is_trial: company?.is_trial ?? true
    })
  }

  // Belt grading: the gym's belts, ladder order. An error = no belts yet: the Belt fields stay hidden
  const fetchBeltRanks = async (cId: string) => {
    const { data, error } = await supabase.from('belt_ranks').select(BELT_RANK_COLUMNS).eq('company_id', cId).order('rank_order')
    if (error) { console.error('Belt ranks error:', error); return [] }
    const ranks = (data || []) as BeltRank[]
    setBeltRanks(ranks)
    // Certificates (search by number); an error = the table isn't there yet = no certificate search
    const certs = await supabase.from('student_certificates').select('id, student_id, certificate_no, from_belt, to_belt, issued_on').eq('company_id', cId)
    setGymCerts(certs.error ? [] : (certs.data || []) as CertHit[])
    return ranks
  }

  // Branches & batches (dojos only for now). An error = the tables don't exist yet: everything stays hidden
  const fetchBatches = async (cId: string) => {
    const [br, ba] = await Promise.all([
      supabase.from('branches').select(BRANCH_COLUMNS).eq('company_id', cId).order('name'),
      loadBatches(supabase, cId),
    ])
    if (br.error || ba.error) { setBatchesOn(false); setBatchesChecked(true); return null }
    setBranchList((br.data || []) as Branch[])
    setBranchFilter(rememberedBranch((br.data || []) as Branch[]))   // last chip picked on this phone
    setBatchList((ba.data || []) as Batch[])
    setBatchesOn(true)
    const att = await supabase.from('attendance').select(ATTENDANCE_COLUMNS).eq('company_id', cId).eq('class_date', localDateIso()).eq('present', true)
    setAttToday(att.error ? null : (att.data || []) as AttendanceRow[])
    setBatchesChecked(true)
    return { branches: (br.data || []) as Branch[], batches: (ba.data || []) as Batch[] }
  }

  // Prefill Add Member from an open enquiry, then clean the URL so a refresh doesn't reopen the form
  // In a dojo the enquiry usually comes from a parent: its phone goes into Parent phone (Child starts ticked)
  const openFromLead = async (leadId: string, dojo: boolean, guardianProbe: PromiseLike<boolean>, solo = false) => {
    const { data: lead, error } = await supabase
      .from('leads')
      .select('id, name, phone, source, interest, status')
      .eq('id', leadId)
      .maybeSingle()
    router.replace('/company')
    if (error || !lead || !isOpen({ status: lead.status as LeadStatus })) {
      if (error) console.error('Lead fetch error:', error)
      return
    }
    const toParent = dojo && await guardianProbe
    setNewClient(prev => ({
      ...prev,
      full_name: lead.name || '',
      phone: toParent ? '' : lead.phone || '',
      guardian_phone: toParent ? lead.phone || '' : '',
      client_type: lead.interest === 'pt' || (solo && lead.interest !== 'membership') ? 'pt' : 'member',
      training: lead.interest === 'pt' ? 'pt' : '',
    }))
    setFromLead({ id: lead.id, name: lead.name, source: lead.source })
    setMessage('')
    setShowForm(true)
  }

  // Batch, plan and amount of the last student added from a form on this phone (a new dojo adds a whole class at once)
  const lastAddedKey = (cId: string) => `cb-form-last-${cId}`
  const lastAdded = (cId: string): LastAdded | null => {
    try { return JSON.parse(localStorage.getItem(lastAddedKey(cId)) || 'null') } catch { return null }
  }

  // Approve a parent's form (#146): Add Student opens filled in; saving it is the approval (create-user claims the form)
  const openFromForm = async (id: string, cId: string, home: Country,
    batchesLoad: ReturnType<typeof fetchBatches> | null, ranksLoad: ReturnType<typeof fetchBeltRanks> | null) => {
    router.replace('/company')
    const [res, places, ranks] = await Promise.all([
      supabase.from('join_requests').select(JOIN_REQUEST_COLUMNS).eq('id', id).eq('company_id', cId).or(TO_DECIDE).maybeSingle(),
      batchesLoad, ranksLoad,
    ])
    const form = res.data as JoinRequest | null
    if (res.error || !form) {
      if (res.error) console.error('Parent form fetch error:', res.error)
      showToast(res.error ? "Couldn't open the form. Try again" : 'That form was already added or declined', 'error')
      return
    }
    const belts = beltOptions(ranks || [])
    const { fields, usedLast } = prefill(form, { home, branches: places?.branches || [], batches: places?.batches || [],
      rankIds: belts.map(b => b.id), last: lastAdded(cId) })
    const blank = blankClient()
    setNewClient({ ...blank, client_type: 'pt', ...fields, end_date: planEndDate(blank.start_date, fields.plan_type || blank.plan_type) })
    // An amount filled in from last time isn't money received: Not paid yet until someone taps Paid
    setAddPay({ notPaid: !!fields.amount_paid, paying: null, paidOn: '', mode: '', ref: '' })
    setAddRefUsed(null)
    const belt = belts.find(b => b.id === fields.rank_id)
    setFromLead(null)
    setFromForm({ id: form.id, says: trainingText(form, belt ? beltLabel(belt) : '', home), usedLast,
      batchUnknown: !form.batch_id, beltUnknown: form.already_training && belts.length > 0 && !belt })
    setMessage('')
    setShowForm(true)
  }

  // ✕ / Cancel on the Add form. A parent's form keeps waiting: empty the fields and go back to the list
  const closeAddForm = () => {
    setShowForm(false); setMessage(''); setFromLead(null)
    if (!fromForm) return
    setFromForm(null)
    setNewClient({ ...blankClient(), client_type: 'pt' })
    setAddPay({ notPaid: false, paying: null, paidOn: '', mode: '', ref: '' })
    router.push('/company/parent-form')
  }

  // One light query, in parallel with the member list: open leads, plus leads updated this month or added this week
  const fetchLeadStats = async (cId: string) => {
    const monthStart = new Date()
    monthStart.setDate(1)
    monthStart.setHours(0, 0, 0, 0)
    const weekStart = parseDate(thisWeekMonday())
    const { data, error } = await supabase
      .from('leads')
      .select('id, status, follow_up_date, created_at, updated_at')
      .eq('company_id', cId)
      .or(`status.in.(new,trial),updated_at.gte."${monthStart.toISOString()}",created_at.gte."${weekStart.toISOString()}"`)
    if (error) { console.error('Leads summary fetch error:', error); return }
    const rows = (data || []) as Pick<Lead, 'status' | 'follow_up_date' | 'created_at' | 'updated_at'>[]
    setLeadStats({ summary: leadSummary(rows, localDateIso()), rows: rows.length })
  }

  // The gym's memberships: every column (money on), or plan + dates without amounts (a manager without money;
  // rpc('gym_membership_status'), supabase/migrations/20261208120000_manager_permissions.sql). amount_paid is then null.
  const loadMembershipRows = async (cId: string): Promise<{ data: any[] | null; error: unknown }> => {
    if (!feesRef.current) return { data: [], error: null } // fees off: no memberships anywhere (the database gives none either)
    if (moneyRef.current) return await loadMemberships(supabase, cId) // every column (*) so memberships.currency is read once it exists
    const { data, error } = await loadGymStatus<object>(supabase)
    return { data: (data || []).map(m => ({ ...m, amount_paid: null })), error }
  }

  // strict (the dojo home's fee run): a read that failed changes nothing on screen and returns null, so nobody is
  // reminded from a half-read list. Otherwise as always; returns what was read.
  const fetchClients = async (cId: string, strict = false): Promise<{ students: Client[]; onHold: Set<string> } | null> => {
    const [
      { data: profiles, error: profilesError },
      { count: archivedTotal },
      { data: memberships, error: membershipsError },
      holdsNow,
      paymentsNow,
    ] = await Promise.all([
      supabase
        .from('profiles')
        .select('*')
        .eq('company_id', cId)
        .eq('role', 'client')
        .is('archived_at', null)
        .order('created_at', { ascending: false }),
      supabase
        .from('profiles')
        .select('id', { count: 'exact', head: true })
        .eq('company_id', cId)
        .eq('role', 'client')
        .not('archived_at', 'is', null),
      loadMembershipRows(cId),
      loadHolds(supabase, cId),
      feesRef.current && moneyRef.current ? loadPayLines(supabase, { companyId: cId }) : null,
    ])

    if (membershipsError) console.error('Memberships fetch error:', membershipsError)
    if (strict && (profilesError || membershipsError || (holdMap && !holdsNow))) return null

    const withMemberships = (list: any[]) => list.map(p => ({
      ...p,
      memberships: (memberships || []).filter((m: any) => m.profile_id === p.id)
    }))

    setPayments(paymentsNow)
    setAllHolds(holdsNow)
    const openHolds = holdsNow ? Object.fromEntries(Object.entries(holdsNow).flatMap(([id, hs]) => { const o = openHoldOf(hs); return o ? [[id, o]] : [] })) : null
    setHoldMap(openHolds)
    const students = withMemberships(profiles || [])
    setClients(students)
    setArchivedCount(archivedTotal || 0)
    fetchTraining(((profiles || []) as Client[]).filter(p => p.client_type === 'pt').map(p => p.id))
    setLoading(false)
    // Keep the archived list fresh if it has been opened before (e.g. after restore)
    if (archivedLoaded.current) fetchArchived(cId, memberships || [])
    return { students, onHold: new Set(Object.keys(openHolds || {})) }
  }

  // Plans from the last 4 weeks for PT clients, and the sessions logged against them
  const fetchTraining = async (ptIds: string[]) => {
    if (!ptIds.length) { setTraining({ plans: [], sessions: [] }); setRecent({ sessions: [], names: {} }); return }
    fetchRecent(ptIds)
    const since = new Date()
    since.setDate(since.getDate() - 34) // 4 weeks back, plus the start of a plan still running then
    const sinceIso = `${since.getFullYear()}-${String(since.getMonth() + 1).padStart(2, '0')}-${String(since.getDate()).padStart(2, '0')}`
    const { data: plans, error } = await supabase
      .from('weekly_plans')
      .select('*')
      .in('client_id', ptIds)
      .gte('week_start', sinceIso)
    if (error) { console.error('Training plans fetch error:', error); return }
    const planIds = (plans || []).map(p => p.id)
    let sessions: AdherenceSession[] = []
    if (planIds.length) {
      const { data, error: sErr } = await supabase
        .from('logged_sessions')
        .select('*')
        .in('weekly_plan_id', planIds)
      if (sErr) { console.error('Training sessions fetch error:', sErr); return }
      sessions = data || []
    }
    setTraining({ plans: plans || [], sessions })
  }

  // Every session PT clients logged this week (plan or not), plus one query for who logged them.
  // Goes back at least 7 days (not just to Monday) so Coach activity can spot clients with no session in 7+ days.
  const fetchRecent = async (ptIds: string[]) => {
    const since = [thisWeekMonday(), localDateIso(-6)].sort()[0]
    const { data, error } = await supabase
      .from('logged_sessions')
      .select('*')
      .in('client_id', ptIds)
      .gte('session_date', since)
      .order('created_at', { ascending: true })
    if (error) { console.error('Recent sessions fetch error:', error); return }
    const sessions = (data || []) as TodaySession[]
    const ids = [...new Set(sessions.map(loggerOf).filter(id => id !== 'client'))]
    let names: Record<string, string> = {}
    if (ids.length) {
      const { data: staff } = await supabase.from('profiles').select('id, full_name').in('id', ids)
      names = Object.fromEntries((staff || []).map(p => [p.id, p.full_name || '']))
    }
    setRecent({ sessions, names })
  }

  const fetchCoaches = async (cId: string) => {
    const { data, error } = await supabase
      .from('profiles')
      // * so photo_url is read once its column exists
      .select('*')
      .eq('company_id', cId)
      .eq('role', 'coach')
      .order('full_name')
    if (error) { console.error('Coaches fetch error:', error); return }
    setCoaches((data || []) as Coach[])
  }

  // Staff login rule (lib/phone.ts staffLogin): India phone (password = phone, like partners);
  // other countries an email + the password the owner sets, or the phone with its country code
  const handleAddCoach = async () => {
    if (!companyId) return
    const name = newCoach.full_name.trim()
    if (!name) { setCoachMessage(`Error: Enter the ${sw.one.toLowerCase()}'s name`); return }
    const login = staffLogin(country, { phoneCountry: newCoach.phone_country || (country ?? 'IN'), phone: newCoach.phone, email: newCoach.email, password: newCoach.password })
    if ('error' in login) { setCoachMessage('Error: ' + login.error); return }
    const { email, password, phone, method } = login
    setSavingCoach(true)
    setCoachMessage('')
    const response = await fetch('/api/create-user', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password, full_name: name, company_id: companyId, role: 'coach', phone: phone || null })
    })
    const result = await response.json()
    setSavingCoach(false)
    if (result.error) { setCoachMessage('Error: ' + result.error); return }
    setNewCoach({ full_name: '', phone: '', email: '', password: '', phone_country: '' })
    setCoachMessage(method === 'email'
      ? `${sw.one} added. They log in with ${email} and the password you set.`
      : `${sw.one} added. Default password = phone number.`)
    showToast(`${sw.one} added ✓`)
    fetchCoaches(companyId)
  }

  const setCoachActive = async (coach: Coach, active: boolean) => {
    const response = await fetch('/api/set-coach-active', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ coachId: coach.id, active })
    })
    const result = await response.json().catch(() => ({ error: 'Network error' }))
    if (!response.ok || result.error) { showToast('Could not save: ' + (result.error || response.status), 'error'); return }
    showToast(active ? `${coach.full_name}'s login is on ✓` : `${coach.full_name}'s login is off`)
    if (companyId) fetchCoaches(companyId)
  }

  const handleSaveCoach = async () => {
    if (!editCoach) return
    const name = editCoach.full_name.trim()
    const phone = editCoach.phone.trim()
    if (!name) { setEditCoachError(`Enter the ${sw.one.toLowerCase()}'s name`); return }
    if (editCoach.phoneLogin && !splitE164(phone, country)) { setEditCoachError(`Enter a valid phone number (${phoneHint(country ?? 'IN')}): they log in with it`); return }
    setSavingEditCoach(true)
    setEditCoachError('')
    const response = await fetch('/api/update-coach', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ coachId: editCoach.id, full_name: name, phone })
    })
    const result = await response.json().catch(() => ({ error: 'Network error' }))
    setSavingEditCoach(false)
    if (!response.ok || result.error) { setEditCoachError("Couldn't save: " + (result.error || response.status)); return }
    const old = coachById[editCoach.id]
    const samePhone = (a: string, b: string) => { const x = splitE164(a, country), y = splitE164(b, country); return x && y ? x.country === y.country && x.local === y.local : a === b }
    const phoneChanged = editCoach.phoneLogin && old && !samePhone(old.phone || '', phone)
    showToast(phoneChanged ? `Saved ✓ ${name.split(' ')[0]} now logs in with ${phone}` : `${sw.one} saved ✓`)
    setEditCoach(null)
    if (companyId) fetchCoaches(companyId)
  }

  // Owner / partner sets a new password for a coach login (api/reset-password allows their own gym's coaches)
  const handleResetCoachPassword = async () => {
    if (!resetCoach) return
    if (resetCoach.password.length < 6) { setResetCoach({ ...resetCoach, error: 'Password must be at least 6 characters' }); return }
    setResetCoach({ ...resetCoach, saving: true, error: '' })
    const response = await fetch('/api/reset-password', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ userId: resetCoach.id, newPassword: resetCoach.password })
    })
    const result = await response.json().catch(() => ({ error: 'Network error' }))
    if (!response.ok || result.error) { setResetCoach({ ...resetCoach, saving: false, error: "Couldn't reset: " + (result.error || response.status) }); return }
    const name = (coachById[resetCoach.id]?.full_name || sw.one).split(' ')[0]
    showToast(`Password reset ✓ Tell ${name} the new password`)
    setResetCoach(null)
  }

  const handleToggleCoach = (coach: Coach) => {
    if (coach.archived_at) { setCoachActive(coach, true); return }
    setConfirmBox({
      title: `Turn off ${coach.full_name}'s login?`,
      body: 'They can no longer log in. Their past sessions keep showing their name. You can turn the login on again any time.',
      action: 'Turn off',
      onConfirm: () => setCoachActive(coach, false),
    })
  }

  const fetchArchived = async (cId: string, knownMemberships?: unknown[]) => {
    const [{ data: archivedProfiles }, membershipsResult] = await Promise.all([
      supabase
        .from('profiles')
        .select('*')
        .eq('company_id', cId)
        .eq('role', 'client')
        .not('archived_at', 'is', null)
        .order('archived_at', { ascending: false }),
      knownMemberships
        ? Promise.resolve({ data: knownMemberships })
        : loadMembershipRows(cId),
    ])
    const ms = (membershipsResult.data || []) as Membership[] & { profile_id?: string }[]
    setArchivedClients((archivedProfiles || []).map((p: Client) => ({
      ...p,
      memberships: (ms as (Membership & { profile_id: string })[]).filter(m => m.profile_id === p.id),
    })))
    archivedLoaded.current = true
  }

  // Open a client: highlight the tapped row immediately, then navigate
  // (query e.g. "?tab=plans&day=today" opens the Plans tab on today's day, for "Mark today")
  const openClient = (id: string, query = '') => {
    if (openingClientId) return
    setOpeningClientId(id)
    router.push(`/company/client/${id}${query}`)
    setTimeout(() => setOpeningClientId(prev => (prev === id ? null : prev)), 10000) // safety reset
  }

  // Load archived members the first time that tab is opened
  useEffect(() => {
    if (activeFilter === 'archived' && companyId && !archivedLoaded.current) fetchArchived(companyId)
  }, [activeFilter, companyId])

  const handleRestoreClient = async (clientId: string) => {
    // A PT client restored past the PT limit is refused by the database (trigger enforce_pt_limit): say so
    const { error } = await supabase.from('profiles').update({ archived_at: null }).eq('id', clientId)
    if (error) showToast(isPtLimitError(error.message) ? error.message : 'Could not restore: ' + error.message, 'error')
    fetchClients(companyId!)
  }

  // Header: the owner's / partner's full name big ("Grand Master"), "DSSKA · Owner" below; no real name = the gym name big.
  // The owner's word is companies.owner_word, else "Master" for a solo dojo, else "Owner" (lib/company-type.ts ownerWord)
  const staffHead = staffHeader(myRole, myName, managerWord.one, ownerTitle)
  const staffSub = staffSubline(staffHead, companyName, { soloCompany: soloOwnerCompany, isOwner: myRole === 'company_admin', fallback: 'Company Admin' })

  const handleLogout = async () => {
    await supabase.auth.signOut({ scope: 'local' })
    router.push('/login')
  }

  const handleChangePassword = async () => {
    if (passwordData.newPassword !== passwordData.confirmPassword) {
      setPasswordMessage('Passwords do not match')
      return
    }
    if (passwordData.newPassword.length < 6) {
      setPasswordMessage('Password must be at least 6 characters')
      return
    }
    const { error } = await supabase.auth.updateUser({ password: passwordData.newPassword })
    if (error) {
      setPasswordMessage('Error: ' + error.message)
    } else {
      setPasswordMessage('Password changed successfully! ✓')
      showToast('Password changed ✓')
      setPasswordData({ newPassword: '', confirmPassword: '' })
      setTimeout(() => { setShowSettings(false); setPasswordMessage('') }, 2000)
    }
  }

  const handleSaveLogo = async () => {
    // .select() so a save blocked by database rules (0 rows changed) isn't reported as saved
    const { data, error } = await supabase.from('companies').update({ logo_url: logoUrl }).eq('id', companyId!).select('id')
    if (error || !data?.length) {
      showToast(error ? 'Could not save logo: ' + error.message : 'Only the owner can change the logo.', 'error')
      return
    }
    setLogoSaved(true)
    showToast('Logo saved ✓')
    setTimeout(() => setLogoSaved(false), 2000)
  }

  // The new member's country, phone code and payment currency. Multi-country off: always the gym's own.
  const baseCurrency = normalizeCurrency(currency)
  const newClientPlace = (): { country: Country; phoneCountry: PhoneCountry; currency: string } => {
    const home = country ?? 'IN'
    if (!multiCountry) return { country: home, phoneCountry: home, currency: baseCurrency }
    const c = normalizeCountry(newClient.country || home)
    return {
      country: c,
      phoneCountry: (newClient.phone_country || c) as PhoneCountry,
      currency: newClient.currency || defaultCurrencyFor(c),
    }
  }
  // A country's own currency when the gym allows it, else the gym's base currency
  const defaultCurrencyFor = (c: Country) => {
    const own = COUNTRIES.find(x => x.code === c)?.currency
    return own && allowedCurrencies.includes(own) ? own : baseCurrency
  }

  // How the new member will log in: a username (every country), an email (outside India only), or not at all
  // (coach-run member, Create login later). The phone is for contact / WhatsApp only: new members never get a phone login.
  // Existing phone logins keep working (lib/phone.ts, login page).
  const newClientLogin = (): { kind: 'email' | 'username'; email: string; shown: string } | { kind: 'none' } | { kind: 'bad-email' } | { kind: 'bad-username'; problem: string } => {
    const place = newClientPlace()
    // Martial arts: students never get a login (lib/labels.ts studentLoginsOffered)
    if (!studentLoginsOffered(businessType)) return { kind: 'none' }
    const u = normalizeUsername(newClient.username)
    if (u) {
      const problem = usernameProblem(u)
      return problem ? { kind: 'bad-username', problem } : { kind: 'username', email: usernameEmail(u), shown: u }
    }
    const entered = loginMethod(place.country) === 'phone' ? '' : newClient.email.trim()
    if (entered) {
      return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(entered) ? { kind: 'email', email: entered, shown: entered } : { kind: 'bad-email' }
    }
    return { kind: 'none' }
  }

  // Child with parent details (only once the guardian columns exist): ticked by default for a dojo
  const newClientChild = () => guardianColumns && (newClient.child ?? isDojo(businessType))
  const newClientParentCountry = (): PhoneCountry => (newClient.guardian_phone_country || newClientPlace().phoneCountry) as PhoneCountry
  // Past member (already left): no membership, created archived, not counted in the limits
  const newClientPast = () => datesColumns && newClient.past
  // Joined on: the membership start date until changed; a past member has no membership, so it's typed
  const newClientJoined = () => newClient.joined_on ?? (newClientPast() ? '' : newClient.start_date)
  // Belt since: the membership start date until changed (a past member: the joined date)
  const newClientBeltSince = () => newClient.belt_since ?? (newClientPast() ? newClientJoined() : newClient.start_date)

  const companyToday = localNow(normalizeCountry(country)).date   // the company's date: payments, revenue
  // The Add form's fee and payment (Payments v1, #139). No amount = a ₹0 fee, nothing due (as before)
  const addPayment = (profileId = ''): PayDraft => {
    const price = newClient.amount_paid.trim() || '0'
    return {
      lines: [{ profile_id: profileId, plan_type: newClient.plan_type, start_date: newClient.start_date, end_date: newClient.end_date,
        price, paying: addPay.notPaid ? '0' : addPay.paying ?? price }],
      currency: currencyColumns ? newClientPlace().currency : null,
      paidOn: addPay.paidOn || companyToday, mode: addPay.mode || defaultMode(country, lastMode()), ref: addPay.ref,
    }
  }

  const handleCreateClient = async () => {
    setSaving(true)
    setMessage('')

    // Joined on, date of birth (required for dojos), left on (past members): lib/member-dates.ts, checked on the server too
    const past = newClientPast()
    if (datesColumns) {
      const today = localDateIso()
      const joined = newClientJoined()
      const problem = dobProblem(newClient.date_of_birth || null, today, dojo)
        || (past && !joined ? 'Enter the date they joined' : null)
        || joinedProblem(joined || null, today)
        || leftProblem(newClient.left_on || null, joined || null, today, past)
      if (problem) {
        setMessage('Error: ' + problem)
        setSaving(false)
        return
      }
    }

    // Child: the parent's phone is required (the student's own phone is optional); a past member's only if typed
    const child = newClientChild()
    if (child && (!past || newClient.guardian_phone.trim()) && !validLocalDigits(newClientParentCountry(), newClient.guardian_phone)) {
      setMessage(`Error: Enter the parent's phone (${phoneHint(newClientParentCountry())})`)
      setSaving(false)
      return
    }

    // The payment is checked before the person is created
    const payment = !past && feesRef.current ? addPayment() : null
    if (payment) {
      const problem = addPay.notPaid && !newClient.amount_paid.trim() ? 'Enter the amount that is due' : paymentProblem(payment, companyToday)
      if (problem) {
        setMessage('Error: ' + problem)
        setSaving(false)
        return
      }
      if (!addRefUsed && payingTotal(payment.lines) > 0 && payment.mode !== 'cash') {
        const used = await usedReference(supabase, payment.ref)
        if (used) {
          setAddRefUsed(used)
          setMessage('')
          setSaving(false)
          return
        }
      }
    }

    // Limits count active members only: a past member (created archived) doesn't need a free place
    const { count } = past ? { count: 0 } : await supabase
      .from('profiles')
      .select('*', { count: 'exact', head: true })
      .eq('company_id', companyId!)
      .eq('role', 'client')
      .is('archived_at', null)

    if (!past && (count || 0) >= clientLimit) {
      setMessage(`Client limit reached (${clientLimit}). Contact CoachBoard to increase your limit.`)
      setSaving(false)
      return
    }

    // PT limit (lib/pt-limit.ts): the server and the database check it too
    if (!past && (dojo || newClient.client_type === 'pt') && ptLimitReached(ptLimit, ptCount)) {
      setMessage(ptLimitMessage(ptLimit!))
      setSaving(false)
      return
    }

    // A login is optional: the coach can enter everything and share progress themselves.
    // A username (any country) if given; else, outside India (lib/locale.ts loginMethod), an email if given;
    // else no login (newClientLogin). The phone is for contact only.
    const place = newClientPlace()
    const login = newClientLogin()
    if (login.kind === 'bad-username') {
      setMessage('Error: ' + login.problem)
      setSaving(false)
      return
    }
    if (login.kind === 'username' && (newUsernameStatus === 'taken' || newUsernameStatus === 'checking')) {
      setMessage(newUsernameStatus === 'taken' ? `Error: Username ${login.shown} is taken. Pick one of the suggestions` : 'Checking the username… try again in a second')
      setSaving(false)
      return
    }
    if (login.kind === 'bad-email') {
      setMessage('Error: That email doesn\'t look right. Fix it, or leave it empty to add the ' + mw.one.toLowerCase() + ' without a login')
      setSaving(false)
      return
    }
    if (selfTrainingGym && selfColumn && !dojo && !newClient.training && !past) {
      setMessage('Error: Pick PT, Self-training or Membership only')
      setSaving(false)
      return
    }
    if (login.kind !== 'none' && newClient.password.length < 6) {
      setMessage('Error: Temporary password must be at least 6 characters')
      setSaving(false)
      return
    }

    const response = await fetch('/api/create-user', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ...(login.kind === 'none' ? { no_login: true }
          : login.kind === 'username' ? { username: login.shown, password: newClient.password }
          : { email: login.email, password: newClient.password }),
        full_name: newClient.full_name,
        company_id: companyId,
        ...(fromForm ? { join_request_id: fromForm.id } : {}),
        role: 'client',
        // International format (+919876543210), lib/phone.ts
        phone: clientPhoneValue(place.phoneCountry, newClient.phone),
        trainer_name: newClient.trainer_name,
        diet_plan: dojo ? '' : newClient.diet_plan,
        // Dojo: date of birth (age before the dates SQL), gender and medical conditions are entered here (one screen)
        ...(dojo ? {
          ...(datesColumns ? {} : { age: newClient.age ? parseInt(newClient.age) : null }),
          gender: newClient.gender || null,
          medical_conditions: newClient.medical_conditions.trim() || null,
        } : {}),
        // Gyms / coaches: optional age, or a date of birth (the server works the age out from it)
        ...(!dojo && datesColumns && !newClient.date_of_birth && newClient.age ? { age: parseInt(newClient.age) } : {}),
        // Joined on / date of birth / past member (lib/member-dates.ts; checked again on the server)
        ...(datesColumns ? {
          joined_on: newClientJoined() || null,
          date_of_birth: newClient.date_of_birth || null,
          ...(past ? { past: true, left_on: newClient.left_on } : {}),
        } : {}),
        ...(dojo ? { client_type: 'pt' }
          : selfTrainingGym && selfColumn && newClient.training ? trainingFields(newClient.training, true)
          : { client_type: newClient.client_type }),
        primary_coach_id: !coachCompany && newClient.primary_coach_id ? newClient.primary_coach_id : null,
        // Dojo with branches & batches: branch and home batch (checked on the server)
        ...(dojo && batchesOn ? { branch_id: newClient.branch_id || null, batch_id: newClient.batch_id || null } : {}),
        // Belt grading on: the belt they join with (default White) and since when (default the start date)
        ...(beltsOn ? {
          current_rank_id: newClient.rank_id || defaultBeltId(beltRanks),
          rank_achieved_on: newClientBeltSince() || null,
        } : {}),
        // Parent details (Child ticked, guardian columns only); stored like phone (+<code><digits>)
        ...(child ? {
          guardian_name: newClient.guardian_name.trim(),
          guardian_phone: clientPhoneValue(newClientParentCountry(), newClient.guardian_phone),
          guardian_relation: newClient.guardian_relation,
        } : {}),
        // Once the multi-country SQL has run: the client's country and default currency
        ...(currencyColumns ? { country: place.country, currency: place.currency } : {})
      })
    })

    const result = await response.json()
    if (result.error) {
      setMessage('Error: ' + result.error)
      setSaving(false)
      return
    }

    // '' = saved (or nothing to save: past member, fees off)
    let paymentNote = ''
    let newReceipt: { share: ReceiptShare; title: string } | null = null
    if (payment) {
      const result2 = await recordPayment(supabase, paymentPayload(newRequestId(), { ...payment, lines: addPayment(result.userId).lines }))
      if (result2.status === 'saved') {
        const paid = payingTotal(payment.lines)
        if (paid > 0) rememberMode(payment.mode)
        const { receipt_no, share_token } = result2.saved
        if (paid > 0 && receipt_no && share_token) newReceipt = {
          title: `${mw.one} added ✓ ${formatMoneyExact(paid, payment.currency || currency)} saved`,
          share: { receipt_no, share_token, total: paid, currency: payment.currency || currency || 'INR',
            lines: [{ name: newClient.full_name, period: periodLabel(newClient.start_date, newClient.end_date, country) }],
            person: { full_name: newClient.full_name, phone: clientPhoneValue(place.phoneCountry, newClient.phone),
              ...(child ? { guardian_name: newClient.guardian_name.trim(), guardian_phone: clientPhoneValue(newClientParentCountry(), newClient.guardian_phone) } : {}) } },
        }
      }
      else if (result2.status === 'refused') paymentNote = `the fee wasn't saved: ${result2.message}. Open them → ⋯ → Take payment`
      else paymentNote = 'no answer came back for the fee. Open them and check before taking the payment again'
    }

    // Success shows as the green pop-up below; the form's message line is cleared so it isn't still there next time
    setMessage('')
    if (fromLead) {
      // Mark the enquiry Joined; the member is kept even if this fails
      const { data: updated, error: leadError } = await supabase
        .from('leads')
        .update({ status: 'joined', converted_profile_id: result.userId, follow_up_date: null })
        .eq('id', fromLead.id)
        .select('id')
      if (leadError) console.error('Lead update error:', leadError)
      if (leadError || !updated?.length) showToast(`${mw.one} added, but the enquiry wasn't updated`, 'error')
      else { showToast(`${mw.one} added ✓ · enquiry marked Joined`); fetchLeadStats(companyId!) }
      setFromLead(null)
    } else if (fromForm && !past) {
      if (newClient.batch_id || newClient.amount_paid) {
        const last: LastAdded = { branch_id: newClient.branch_id, batch_id: newClient.batch_id, plan_type: newClient.plan_type, amount: newClient.amount_paid }
        try { localStorage.setItem(lastAddedKey(companyId!), JSON.stringify(last)) } catch { /* private mode */ }
      }
      const { count, error: countError } = await supabase.from('join_requests').select('id', { count: 'exact', head: true }).eq('company_id', companyId!).or(TO_DECIDE)
      const left = countError ? null : count ?? 0
      setFormsWaiting(left ?? Math.max(0, formsWaiting - 1))
      const msg = addedMessage({ dojo: companyName, country, batch: batchList.find(b => b.id === newClient.batch_id) || null,
        person: { full_name: newClient.full_name, phone: clientPhoneValue(place.phoneCountry, newClient.phone),
          ...(child ? { guardian_name: newClient.guardian_name, guardian_phone: clientPhoneValue(newClientParentCountry(), newClient.guardian_phone) } : {}) } })
      // Shown after the receipt sheet, if there is one. Problems are said here, not in a toast behind the sheet
      setFormAdded({ name: newClient.full_name, url: msg.url, hasNumber: msg.hasNumber, left,
        note: [paymentNote && `But ${paymentNote}.`, result.warning].filter(Boolean).join(' ') })
      setFromForm(null)
    } else if (past) {
      setFromForm(null)
      showToast(`Past ${mw.one.toLowerCase()} added ✓ · in Archived`)
    } else if (!paymentNote && !newReceipt) {
      showToast(`${mw.one} added ✓`)
    }
    if (newReceipt) setReceipt(newReceipt)
    // Added, but no fee: the list shows "No plan" until one is saved
    const viaForm = fromForm && !past
    if (paymentNote && !viaForm) showToast(`${mw.one} added, but ${paymentNote}`, 'error')
    if (result.warning && !viaForm) showToast(`${mw.one} added. ${result.warning}`, 'error')
    setNewClient({ ...blankClient(), client_type: coachCompany ? 'pt' : 'member' })
    setAddPay({ notPaid: false, paying: null, paidOn: '', mode: '', ref: '' })
    setAddRefUsed(null)
    setShowForm(false)
    setSaving(false)
    fetchClients(companyId!)
  }

  const trialDaysLeft = () => {
    // Days left including today (end date is the last full day); null when no end date is set
    const d = daysUntil(trialInfo?.trial_end)
    return d == null ? null : d + 1
  }

  // Dojo branch chips: the list and its tab counts follow the chosen branch ('all' = everyone)
  const inBranch = (c: Client) => !dojo || !batchesOn || branchFilter === 'all'
    || (branchFilter === 'none' ? !c.branch_id : c.branch_id === branchFilter)
  const branchClients = clients.filter(inBranch)
  // On hold (open member_holds row) wins over Active / Expiring / Expired (lib/holds.ts memberStatus)
  const statusOf = (c: Client) => memberStatus(latestMembership(c.memberships), holdMap?.[c.id], new Date(), fees)
  const statusCounts = {
    active: branchClients.filter(c => statusOf(c) === 'active').length,
    expiring: branchClients.filter(c => statusOf(c) === 'expiring').length,
    expired: branchClients.filter(c => statusOf(c) === 'expired').length,
    on_hold: branchClients.filter(c => statusOf(c) === 'on_hold').length,
  }
  const todayIsoNow = localDateIso()
  const onHoldClients = clients.filter(c => holdMap?.[c.id])
  const holdOverdue = onHoldClients.filter(c => expectedBackText(holdMap![c.id], todayIsoNow, country)?.overdue)
  const branchById = Object.fromEntries(branchList.map(b => [b.id, b]))
  const batchById = Object.fromEntries(batchList.map(b => [b.id, b]))
  // Dojo with attendance: the Training / Sensei activity cards (logged sessions) give way to the Attendance card
  const attendanceMode = dojo && batchesOn && attToday !== null
  const todaysBatches = attendanceMode
    ? batchesMeetingOn(batchList.filter(b => !branchById[b.branch_id]?.is_archived), localDateIso())
    : []
  const dojoPending = dojo && !batchesChecked

  // ---- Payments (#139): the shared Paid sheet for one person, plus brothers / sisters whose fee is due too ----
  const holdIds = new Set(onHoldClients.map(c => c.id))
  const openPaid = (people: Client[]) => {
    const extra = dueSiblings(people[0], clients, country, holdIds).filter(s => !people.some(p => p.id === s.id))
    setPaidTarget({ people: [...people, ...extra] })
  }
  const paidMap = payments ? paidByPeriod(payments) : null

  // The WhatsApp link a row's Remind / Send reminder opens (null = the button opens the member instead).
  // One rule for the table and the dojo home's Fees card, so both open the same message and number.
  // family = every child in the Fees card's row (client included): the message names all of them, not just the first
  const reminderUrl = (client: Client, family: Client[] = []): string | null => {
    const siblings = family.filter(s => s.id !== client.id).flatMap(s => {
      const sm = latestMembership(s.memberships)
      return sm ? [{ name: s.full_name, dueDate: sm.end_date, amount: sm.amount_paid, currency: sm.currency || currency }] : []
    })
    const m = latestMembership(client.memberships)
    const status = statusOf(client)
    if (status === 'on_hold') return null   // no reminders while on hold
    const days = m ? daysLeft(m.end_date) : null
    // Dojos only: fee due today or within 7 days and a parent WhatsApp number → "Send reminder" to the parent
    // (lib/guardian.ts feeReminder). Otherwise the row's usual Remind / Follow Up message.
    const fee = dojo && status === 'expiring' && m
      ? feeReminder({ student: client, dueDate: m.end_date, daysLeft: days, amount: m.amount_paid,
          currency: m.currency || currency, dojoName: companyName, country, upiId, siblings })
      : null
    if (fee) return `https://wa.me/${fee.waDigits}?text=${encodeURIComponent(fee.text)}`
    // To the parent when a valid parent phone is set, else the member (lib/guardian.ts). Country code + number
    // for wa.me (+919876543210 or old 9876543210; lib/phone.ts waDigits). No parent: as always.
    const to = reminderRecipient(client, country)
    if ((status === 'expiring' || status === 'expired') && to.waDigits) {
      const msg = reminderText({
        status, memberFirst: [client.full_name, ...(to.toParent ? siblings.map(s => s.name) : [])].map(n => n.split(' ')[0]).join(' & '), parentFirst: to.greetName,
        companyName, endDate: m?.end_date, businessType, toParent: to.toParent, country,
      })
      return `https://wa.me/${to.waDigits}?text=${encodeURIComponent(msg)}`
    }
    return null
  }
  // Chips: active branches, plus archived ones that still have students; "No branch" when someone has none
  const branchChips = dojo && batchesOn
    ? branchList.filter(b => !b.is_archived || clients.some(c => c.branch_id === b.id))
    : []
  const noBranchCount = clients.filter(c => !c.branch_id).length

  const expiringSoonClients = clients.filter(c => {
    if (holdMap?.[c.id]) return false   // on hold: not due to pay while paused
    const m = latestMembership(c.memberships)
    if (!m) return false
    const d = daysLeft(m.end_date)
    return d >= 0 && d <= 7
  })
  const expiringSoonCount = expiringSoonClients.length
  // Money is added up per currency (D3): a membership counts in the currency it was paid in (base currency if not set).
  // Only when more than one currency has amounts is a figure shown as "₹48,000 · AED 3,200"; otherwise exactly as before.
  const amountOf = (m: Membership) => Number(m.amount_paid) || 0
  const currencyOf = (m: Membership) => m.currency
  const byCurrency = (ms: Membership[]) => groupByCurrency(ms, amountOf, currencyOf, currency)
  // The one currency of a figure (the base currency when it has no amounts); null when it has several
  const singleCurrency = (groups: { currency: string }[]) => groups.length > 1 ? null : (groups[0]?.currency ?? baseCurrency)
  const expiringSoonMemberships = expiringSoonClients.map(c => latestMembership(c.memberships)).filter((m): m is Membership => !!m)
  const expiringSoonByCurrency = byCurrency(expiringSoonMemberships)
  const expiringSoonRevenue = expiringSoonMemberships.reduce((sum, m) => sum + amountOf(m), 0)

  // Money received (Payments v1, #139): non-void receipts by the day they were paid, archived people included. The monthly
  // report adds up with the same helper (lib/payments.ts receivedIn). Fees before receipts count on their start date.
  const now = new Date()
  const received = payments ?? []
  const monthReceived = (back: number) => {
    const { from, to } = monthSpan(companyToday, back)
    return receivedIn(received, from, to, currency)
  }
  const totalOf = (groups: { amount: number }[]) => groups.reduce((sum, g) => sum + g.amount, 0)
  const thisMonthReceived = monthReceived(0)
  const thisMonthByCurrency = thisMonthReceived.byCurrency
  const thisMonthRevenue = totalOf(thisMonthByCurrency)
  const lastMonthReceived = monthReceived(1)
  const lastMonthRevenue = totalOf(lastMonthReceived.byCurrency)

  // % vs last month only when both months are in the same single currency (amounts in different currencies don't add up)
  const twoMonthCurrency = singleCurrency(sumLines([...thisMonthReceived.lines, ...lastMonthReceived.lines], currency))
  const revenueChange = lastMonthRevenue === 0 || twoMonthCurrency === null ? null : Math.round(((thisMonthRevenue - lastMonthRevenue) / lastMonthRevenue) * 100)

  const monthlyRevenueTrend = Array.from({ length: 6 }, (_, i) => {
    const { byCurrency: groups, lines } = monthReceived(5 - i)
    return { label: formatDate(monthSpan(companyToday, 5 - i).from, country, 'month'), revenue: totalOf(groups), groups, lines, isCurrentMonth: i === 5 }
  })
  // One currency across the 6 months: bars as before. Several: each month's amounts per currency, no bars.
  const trendCurrency = singleCurrency(sumLines(monthlyRevenueTrend.flatMap(t => t.lines), currency))
  const maxMonthlyRevenue = Math.max(...monthlyRevenueTrend.map(m => m.revenue), 1)

  const planColors: Record<string, string> = {
    '1 Month': 'bg-blue-500', '3 Months': 'bg-teal-500',
    '6 Months': 'bg-green-500', '1 Year': 'bg-emerald-400'
  }
  const PLANS = ['1 Month', '3 Months', '6 Months', '1 Year']
  const thisMonthByPlan = [...PLANS, 'Other'].map(plan => {
    const lines = thisMonthReceived.lines.filter(l => (PLANS.includes(l.plan_type || '') ? l.plan_type : 'Other') === plan)
    const groups = sumLines(lines, currency)
    return { plan, revenue: totalOf(groups), groups, count: lines.length }
  }).filter(p => p.revenue > 0)
  const thisMonthCurrency = singleCurrency(thisMonthByCurrency)
  const thisMonthCount = thisMonthByPlan.reduce((sum, p) => sum + p.count, 0)

  const expiredClients = clients.filter(c => statusOf(c) === 'expired')
  const ptCount = clients.filter(c => c.client_type === 'pt').length

  // Adherence for PT clients: this week's plan per client (null = no plan this week)
  const ptClients = clients.filter(c => c.client_type === 'pt')
  const weekAdherence: Record<string, Adherence | null | 'no-plan'> = {}
  // A session dated before its plan started counts in its own week instead (lib/adherence.ts, 14 Nov)
  const trainingSessions = training ? withoutEarlyLinks(training.sessions, training.plans) : []
  if (training) {
    for (const c of ptClients) {
      const plan = currentPlan(training.plans.filter(p => p.client_id === c.id))
      weekAdherence[c.id] = plan ? planAdherence(plan, trainingSessions) : 'no-plan'
    }
  }
  const weekTotals = Object.values(weekAdherence).reduce<Adherence>((t, a) =>
    a && a !== 'no-plan' ? { planned: t.planned + a.planned, done: t.done + a.done } : t, { planned: 0, done: 0 })
  const fourWeeks = training ? recentAdherence(training.plans, trainingSessions, 4) : null
  const noPlanClients = ptClients.filter(c => weekAdherence[c.id] === 'no-plan')
  const withPlanCount = ptClients.filter(c => { const a = weekAdherence[c.id]; return a && a !== 'no-plan' }).length
  // Today's sessions (#41): trained today, today's workout not done yet, workout days missed this week
  const todayIso = localDateIso()
  const ptById = Object.fromEntries(ptClients.map(c => [c.id, c]))
  const trainedToday = (recent?.sessions || []).filter(s => s.session_date === todayIso && ptById[s.client_id])
  const trainedTodayIds = new Set(trainedToday.map(s => s.client_id))
  const dueToday: { c: Client; label: string }[] = []
  const missedWeek: { c: Client; days: string[] }[] = []
  if (training) {
    for (const c of ptClients) {
      const plan = currentPlan(training.plans.filter(p => p.client_id === c.id))
      if (!plan) continue
      const r = missedAndDue(plan, trainingSessions as TodaySession[], todayIso)
      if (r.dueToday && !trainedToday.some(s => s.client_id === c.id)) dueToday.push({ c, label: r.dueToday.label })
      if (r.missed.length) missedWeek.push({ c, days: r.missed.map(d => d.day) })
    }
    missedWeek.sort((a, b) => b.days.length - a.days.length)
  }
  const byLogger = Object.entries(sessionsByLogger(recent?.sessions || [], thisWeekMonday(), todayIso))
    .sort(([a, x], [b, y]) => (a === 'client' ? 1 : 0) - (b === 'client' ? 1 : 0) || y.today - x.today || y.week - x.week)
  const coachById = Object.fromEntries(coaches.map(c => [c.id, c]))
  const activeCoaches = coaches.filter(c => !c.archived_at)
  const loggerName = (id: string) => {
    if (id === 'client') return 'Clients themselves'
    // A name saved as "Coach Ravi" shouldn't read "Coach Coach"
    const first = (recent?.names[id] || coachById[id]?.full_name || '').trim().replace(/^(coach|sensei)\s+/i, '').split(/\s+/)[0]
    // Only coach / sensei logins read "Coach Ravi"; the owner / a partner shows by name ("by Anand")
    if (!coachById[id]) return first || 'staff'
    return first ? `${sw.one} ${first}` : sw.one
  }
  const loggedByText = (s: TodaySession) => (loggerOf(s) === 'client' ? 'by client' : `by ${loggerName(loggerOf(s))}`)

  // Coach activity (#40): per coach today / since Mon, covering, their clients trained by others, needs attention.
  // Uses data already loaded (PT clients, this week's sessions, memberships, coaches): no query per row.
  const weekMonday = thisWeekMonday()
  const weekSessions = (recent?.sessions || []).filter(s => s.session_date >= weekMonday && s.session_date <= todayIso && ptById[s.client_id])
  const coachActivity = coaches
    .map(coach => {
      const mine = weekSessions.filter(s => s.logged_by === coach.id)
      const todays = mine.filter(s => s.session_date === todayIso)
      const names = (list: TodaySession[]) => [...new Set(list.map(s => s.client_id))].map(id => ptById[id]).filter(Boolean)
      const coveringOf = (list: TodaySession[]) => list.filter(s => isCovering(s, ptById[s.client_id])).length
      // This coach's own clients (primary coach) trained this week by another staff member
      const byOthers = names(weekSessions.filter(s => {
        const c = ptById[s.client_id]
        return c?.primary_coach_id === coach.id && loggerOf(s) !== 'client' && s.logged_by !== coach.id
      }))
      return {
        coach,
        today: { sessions: todays.length, clients: names(todays), covering: coveringOf(todays) },
        week: { sessions: mine.length, clients: names(mine), covering: coveringOf(mine) },
        byOthers,
      }
    })
    .filter(a => !a.coach.archived_at || a.week.sessions > 0)
  const lastSessionOf: Record<string, string> = {}
  for (const s of recent?.sessions || []) if (!lastSessionOf[s.client_id] || s.session_date > lastSessionOf[s.client_id]) lastSessionOf[s.client_id] = s.session_date
  const attentionClients = ptClients.filter(c => !activityCoach || c.primary_coach_id === activityCoach)
  const idleClients = attentionClients.filter(c => !lastSessionOf[c.id]) // nothing in the last 7 days (recent goes back 7 days)
  const noPrimaryClients = activityCoach ? [] : ptClients.filter(c => !c.primary_coach_id || !coachById[c.primary_coach_id])
  const membershipAttention = attentionClients
    .map(c => ({ c, m: latestMembership(c.memberships) }))
    .map(x => ({ ...x, left: x.m ? daysUntil(x.m.end_date) : null }))
    .filter((x): x is { c: Client; m: Membership; left: number } => x.left !== null && x.left <= 7 && !holdMap?.[x.c.id])
    .sort((a, b) => a.left - b.left)
  // Coach assignments: PT clients per primary coach (Off coaches shown only while they still have clients)
  const assignments = coaches
    .map(coach => ({ coach, clients: ptClients.filter(c => c.primary_coach_id === coach.id) }))
    .filter(a => !a.coach.archived_at || a.clients.length > 0)
    .sort((a, b) => b.clients.length - a.clients.length || a.coach.full_name.localeCompare(b.coach.full_name))
  const unassigned = ptClients.filter(c => !c.primary_coach_id || !coachById[c.primary_coach_id])
  const maxAssigned = Math.max(1, ...assignments.map(a => a.clients.length), unassigned.length)

  // Search by certificate number: exact match, trimmed + uppercase (a digits-only search can match a phone too: both show)
  const certHitById: Record<string, CertHit> = Object.fromEntries(
    certificateMatches(searchQuery, gymCerts).map(c => [c.student_id, c]))
  const filteredClients = (activeFilter === 'archived' ? archivedClients : clients)
    .filter(inBranch)
    .filter(c => activeFilter === 'all' || activeFilter === 'archived' || statusOf(c) === activeFilter)
    .filter(c => {
      if (!searchQuery.trim()) return true
      const q = searchQuery.toLowerCase()
      const qDigits = q.replace(/\D/g, '')
      return c.full_name.toLowerCase().includes(q) || (c.phone || '').includes(q)
        // Parent name / phone (digits only, so "98765 43210" finds +919876543210)
        || (c.guardian_name || '').toLowerCase().includes(q)
        || (!!qDigits && (c.guardian_phone || '').replace(/\D/g, '').includes(qDigits))
        || !!certHitById[c.id]
    })

  if (trialInfo && !trialInfo.is_active) {
    return (
      <div className="min-h-screen bg-gray-950 flex items-center justify-center">
        <div className="bg-gray-900 border border-red-800 rounded-2xl px-8 py-12 text-center max-w-md">
          <p className="text-4xl mb-4">🔒</p>
          <h2 className="text-xl font-bold text-red-400 mb-2">Account Deactivated</h2>
          <p className="text-gray-500 text-sm">Please contact CoachBoard to reactivate your account.</p>
        </div>
      </div>
    )
  }

  // Sections shared by the gym dashboard and the dojo home (app/company/dojo-home.tsx): the same JSX, shown unchanged
  const settingsHint = `${photosOn ? 'Your photo, ' : ''}${fees && myRole === 'company_admin' ? 'receipts, ' : ''}change password`.replace(/^./, c => c.toUpperCase())
  // Settings sits at the bottom of a long page: Close / Done shut it and go back to the top
  const closeSettings = () => { setShowSettings(false); window.scrollTo({ top: 0, behavior: 'smooth' }) }
  const settingsPanel = (
        <div data-testid="settings-panel" className="mx-4 sm:mx-8 mt-4 mb-0 bg-gray-900 border border-gray-800 rounded-2xl p-5 space-y-5">
          <div className="flex items-center justify-between gap-3">
            <h2 className="text-base font-semibold text-white">Settings</h2>
            <button type="button" onClick={closeSettings} data-testid="settings-close"
              className="min-h-[44px] px-4 rounded-lg border border-gray-700 text-sm text-gray-200 hover:bg-gray-800">Close</button>
          </div>
          {photosOn && myId && (
            <div>
              <p className="text-xs text-gray-500 uppercase tracking-wider mb-2">Your photo</p>
              <PhotoPicker profileId={myId} url={myPhoto} name={staffHead.name || myName || 'You'} onChange={setMyPhoto} testId="my-photo" />
              <p className="text-xs text-gray-500 mt-2">Shown at the top of your dashboard. Any phone photo is fine: it&apos;s made small before saving.</p>
            </div>
          )}
          {/* Logo is set by the super admin only (admin edit panel → upload). The raw Supabase Storage
              link isn't shown to the gym; the logo itself still shows in the header above. */}
          {SHOW_LOGO_URL_SETTING && (
          <div>
            <p className="text-xs text-gray-500 uppercase tracking-wider mb-2">Company Logo URL</p>
            <div className="flex gap-2">
              <input type="text" placeholder="https://yourcompany.com/logo.png"
                value={logoUrl} onChange={e => setLogoUrl(e.target.value)}
                className="flex-1 bg-gray-800 text-white rounded-lg px-4 py-2.5 outline-none focus:ring-2 focus:ring-white border border-gray-700 text-sm placeholder-gray-600" />
              <button onClick={handleSaveLogo}
                className="bg-white hover:bg-gray-100 text-gray-900 px-4 py-2.5 rounded-lg transition text-sm font-medium">
                {logoSaved ? '✓ Saved' : 'Save'}
              </button>
            </div>
          </div>
          )}
          {myRole === 'company_admin' && fees && companyId && <ReceiptSettings companyId={companyId} country={country} />}
          <div>
            <p className="text-xs text-gray-500 uppercase tracking-wider mb-2">Change Password</p>
            <div className="relative">
              <input type={showSettingsPasswords ? 'text' : 'password'} placeholder="New password"
                value={passwordData.newPassword}
                onChange={e => setPasswordData({ ...passwordData, newPassword: e.target.value })}
                className="w-full bg-gray-800 text-white rounded-lg px-4 py-2.5 pr-10 outline-none focus:ring-2 focus:ring-white border border-gray-700 text-sm mb-2 placeholder-gray-600" />
              <button type="button" onClick={() => setShowSettingsPasswords(!showSettingsPasswords)}
                className="absolute right-3 top-3 text-gray-500 hover:text-gray-300 transition">
                {showSettingsPasswords
                  ? <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor" className="w-4 h-4"><path strokeLinecap="round" strokeLinejoin="round" d="M3.98 8.223A10.477 10.477 0 001.934 12C3.226 16.338 7.244 19.5 12 19.5c.993 0 1.953-.138 2.863-.395M6.228 6.228A10.45 10.45 0 0112 4.5c4.756 0 8.773 3.162 10.065 7.498a10.523 10.523 0 01-4.293 5.774M6.228 6.228L3 3m3.228 3.228l3.65 3.65m7.894 7.894L21 21m-3.228-3.228l-3.65-3.65m0 0a3 3 0 10-4.243-4.243m4.242 4.242L9.88 9.88" /></svg>
                  : <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor" className="w-4 h-4"><path strokeLinecap="round" strokeLinejoin="round" d="M2.036 12.322a1.012 1.012 0 010-.639C3.423 7.51 7.36 4.5 12 4.5c4.638 0 8.573 3.007 9.963 7.178.07.207.07.431 0 .639C20.577 16.49 16.64 19.5 12 19.5c-4.638 0-8.573-3.007-9.963-7.178z" /><path strokeLinecap="round" strokeLinejoin="round" d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" /></svg>
                }
              </button>
            </div>
            <input type={showSettingsPasswords ? 'text' : 'password'} placeholder="Confirm new password"
              value={passwordData.confirmPassword}
              onChange={e => setPasswordData({ ...passwordData, confirmPassword: e.target.value })}
              className="w-full bg-gray-800 text-white rounded-lg px-4 py-2.5 outline-none focus:ring-2 focus:ring-white border border-gray-700 text-sm placeholder-gray-600" />
            {passwordMessage && (
              <p className={`text-sm mt-2 ${passwordMessage.includes('✓') ? 'text-green-400' : 'text-red-400'}`}>{passwordMessage}</p>
            )}
            <button onClick={handleChangePassword}
              className="w-full bg-white hover:bg-gray-100 text-gray-900 font-semibold py-2.5 rounded-lg transition text-sm mt-3">
              Update Password
            </button>
          </div>
          <button type="button" onClick={closeSettings} data-testid="settings-done"
            className="w-full min-h-[44px] rounded-lg border border-gray-700 text-sm text-gray-200 hover:bg-gray-800">Done</button>
        </div>
  )
  // Near the client limit (9 Dec, Anand chose this over the "Students counted" card, app/plan-meter-card.tsx, which
  // stays in the repo but isn't shown): one line from 5 places before the limit, red when every place is used.
  // Places = active + on hold (the same count as "N of M places" on the student list)
  const places = loading ? null : placesNotice(clients.length, clientLimit, mw.many.toLowerCase())
  const placesLine = places && (
    <div data-testid="places-notice" data-level={places.level}
      className={`mx-4 sm:mx-8 mt-3 rounded-xl px-4 py-2.5 text-sm border ${places.level === 'full'
        ? 'bg-red-950 border-red-800 text-red-300' : 'bg-amber-950 border-amber-800 text-amber-300'}`}>
      {places.text}
    </div>
  )
  // Staff attendance (20 Dec): a partner checks themselves in here; the owner / partners who manage staff see today's counts
  const staffAttendanceLine = staffAttOn && (
    <>
      {myRole === 'partner' && <div className="mx-4 sm:mx-8 mt-3"><StaffCheckinCard companyId={companyId} userId={myId || null} /></div>}
      <StaffTodayCard companyId={companyId} show={can('coaches')} />
    </>
  )
  const subscriptionBanners = (
    <>
      {/* Subscription banners. Once a CoachBoard payment exists, the paid period's banner below replaces the 20-day
          "Subscription renews" one (trials keep theirs) */}
      {trialInfo?.is_active && (trialDaysLeft() ?? 0) > 0 && (trialDaysLeft() ?? 0) <= 20 && (trialInfo.is_trial || !paidUntilDate) && (
        <div className="mx-4 sm:mx-8 mt-4 bg-amber-950 border border-amber-800 rounded-xl px-5 py-3">
          <p className="text-amber-400 text-sm">
            {trialInfo.is_trial
              ? `⚠️ Trial ends in ${trialDaysLeft()} day${trialDaysLeft() === 1 ? '' : 's'} (${formatDate(trialInfo.trial_end, country, 'medium')}). Contact CoachBoard to continue.`
              : `📅 Subscription renews in ${trialDaysLeft()} day${trialDaysLeft() === 1 ? '' : 's'} (${formatDate(trialInfo.trial_end, country, 'medium')}). Contact CoachBoard to renew.`}
          </p>
        </div>
      )}
      {/* No end date = nothing to warn about (not "expired") */}
      {trialInfo?.is_active && trialDaysLeft() !== null && (trialDaysLeft() as number) <= 0 && (
        <div className="mx-4 sm:mx-8 mt-4 bg-red-950 border border-red-800 rounded-xl px-5 py-3">
          <p className="text-red-400 text-sm">
            🔒 {trialInfo.is_trial ? 'Your trial has ended.' : 'Your subscription has expired.'} Contact CoachBoard to reactivate.
          </p>
        </div>
      )}
      {/* Paid period (CoachBoard payments): amber from 7 days before its last day, red once it has ended
          (not when the red "expired" banner above already shows). Tap = /company/billing */}
      {(() => {
        const b = trialInfo?.is_active === false ? null : paymentBanner(paidUntilDate, localDateIso())
        if (!b || !paidUntilDate) return null
        if (b.kind === 'ended' && trialDaysLeft() !== null && (trialDaysLeft() as number) <= 0) return null
        const until = formatDate(paidUntilDate, country, 'medium')
        const due = b.kind === 'due'
        return (
          <button type="button" onClick={() => router.push('/company/billing')} data-testid="payment-banner"
            className={`block w-[calc(100%-2rem)] sm:w-[calc(100%-4rem)] text-left mx-4 sm:mx-8 mt-4 rounded-xl px-5 py-3 border ${due ? 'bg-amber-950 border-amber-800' : 'bg-red-950 border-red-800'}`}>
            <p className={`text-sm ${due ? 'text-amber-400' : 'text-red-400'}`}>
              {due
                ? `📅 Your CoachBoard plan is paid until ${until} (${b.daysLeft === 1 ? 'last day today' : `${b.daysLeft} days left`}). Contact CoachBoard to renew.`
                : `🔒 Your CoachBoard payment period ended on ${until}. Contact CoachBoard to renew.`}
              <span className="text-orange-300"> Payments →</span>
            </p>
          </button>
        )
      })()}

    </>
  )
  const thisMonthCard = (
        <div data-testid="month-card" title={payments ? formatMoneyByCurrency(thisMonthByCurrency, currency) : undefined}
          className={`relative bg-gray-900 border rounded-2xl p-4 select-none transition ${showRevenueDrillIn ? 'border-green-700' : 'border-green-900/50'}`}>
          {/* The card opens the Money page; ▾ opens the split by plan and the last 6 months here */}
          <button type="button" data-nav data-testid="month-card-open" aria-label="Received this month: see every payment" onClick={() => router.push('/company/money')} className="absolute inset-0 w-full rounded-2xl" />
          <div className="flex justify-between items-start">
            <p className="text-xs text-gray-500 uppercase tracking-wider mb-1">Received this month</p>
            <button type="button" data-testid="month-card-plans" aria-label="Split by plan and last 6 months" aria-expanded={showRevenueDrillIn} onClick={() => setShowRevenueDrillIn(!showRevenueDrillIn)}
              className="relative -m-3 p-3 min-w-[44px] min-h-[44px] text-gray-500 text-sm"><span className={`transition-transform inline-block ${showRevenueDrillIn ? 'rotate-180' : ''}`}>▾</span></button>
          </div>
          {!payments ? (
            <p className="text-xs text-gray-500">{loading ? 'Loading…' : 'Payments couldn’t be loaded. Refresh to try again.'}</p>
          ) : thisMonthCurrency !== null ? (
            <p className="text-3xl font-bold text-green-400">
              {formatMoneyCompact(thisMonthRevenue, currency === null ? null : thisMonthCurrency)}
            </p>
          ) : (
            // Several currencies this month: one line each
            <div className="text-green-400 font-bold leading-tight">
              {thisMonthByCurrency.map(g => (
                <p key={g.currency} className="text-xl">{formatMoneyCompact(g.amount, g.currency)}</p>
              ))}
            </div>
          )}
          {revenueChange !== null ? (
            <p className={`text-xs mt-1 font-medium ${revenueChange >= 0 ? 'text-green-500' : 'text-red-400'}`}>
              {revenueChange >= 0 ? '↑' : '↓'} {Math.abs(revenueChange)}% vs last month
            </p>
          ) : (
            <p className="text-xs text-gray-600 mt-1">
              {formatDate(new Date(), country, 'monthLong')}
            </p>
          )}
        </div>
  )
  const revenueDrillIn = (
        <div className="px-4 sm:px-8 pt-3">
          <div className="bg-gray-900 border border-green-900/30 rounded-2xl p-5 space-y-5">
            {!payments && !loading && <p className="text-xs text-red-300">Payments couldn’t be loaded. Refresh to try again.</p>}

            {/* By plan type */}
            {thisMonthByPlan.length > 0 ? (
              <div>
                <p className="text-xs text-gray-500 uppercase tracking-wider mb-3">
                  {formatDate(now, country, 'monthLong')} — by plan
                </p>
                <div className="space-y-2.5">
                  {thisMonthByPlan.map(({ plan, revenue, groups, count }) => {
                    // Several currencies: bar by number of payments (amounts in different currencies don't add up)
                    const pct = thisMonthCurrency === null
                      ? (thisMonthCount > 0 ? Math.round((count / thisMonthCount) * 100) : 0)
                      : thisMonthRevenue > 0 ? Math.round((revenue / thisMonthRevenue) * 100) : 0
                    return (
                      <div key={plan} className="flex items-center gap-3">
                        <p className="text-xs text-gray-400 w-20 flex-shrink-0">{plan}</p>
                        <div className="flex-1 bg-gray-800 rounded-full h-2">
                          <div className={`h-2 rounded-full ${planColors[plan] || 'bg-gray-500'}`} style={{ width: `${pct}%` }} />
                        </div>
                        <p className={`text-xs text-gray-400 text-right flex-shrink-0 ${groups.length > 1 ? 'w-40' : 'w-28'}`}>
                          {groups.length > 1 ? formatMoneyByCurrency(groups, currency) : formatMoney(revenue, currency === null ? null : singleCurrency(groups))} <span className="text-gray-600">({count})</span>
                        </p>
                      </div>
                    )
                  })}
                </div>
              </div>
            ) : (
              <p className="text-xs text-gray-600">No payments received this month yet.</p>
            )}

            {/* Monthly trend */}
            <div className="border-t border-gray-800 pt-4">
              <p className="text-xs text-gray-500 uppercase tracking-wider mb-3">Last 6 months</p>
              <div className="space-y-2">
                {monthlyRevenueTrend.map(({ label, revenue, groups, isCurrentMonth }) => {
                  const pct = Math.round((revenue / maxMonthlyRevenue) * 100)
                  if (trendCurrency === null) return (
                    <div key={label} className="flex items-center gap-3">
                      <p className={`text-xs w-8 flex-shrink-0 ${isCurrentMonth ? 'text-green-400 font-medium' : 'text-gray-500'}`}>{label}</p>
                      <p className={`text-xs flex-1 ${isCurrentMonth ? 'text-green-400 font-medium' : 'text-gray-500'}`}>
                        {groups.length ? formatMoneyByCurrency(groups, currency, true) : '—'}
                      </p>
                    </div>
                  )
                  return (
                    <div key={label} className="flex items-center gap-3">
                      <p className={`text-xs w-8 flex-shrink-0 ${isCurrentMonth ? 'text-green-400 font-medium' : 'text-gray-500'}`}>{label}</p>
                      <div className="flex-1 bg-gray-800 rounded-full h-2">
                        <div className={`h-2 rounded-full ${isCurrentMonth ? 'bg-green-500' : 'bg-gray-600'}`} style={{ width: `${pct}%` }} />
                      </div>
                      <p className={`text-xs text-right flex-shrink-0 w-20 ${isCurrentMonth ? 'text-green-400 font-medium' : 'text-gray-500'}`}>
                        {revenue > 0
                          ? formatMoneyCompact(revenue, currency === null ? null : trendCurrency)
                          : '—'}
                      </p>
                    </div>
                  )
                })}
              </div>
            </div>

          </div>
        </div>
  )
  const coachesSection = trainModule && !coachCompany && can('coaches') ? (
        <div data-testid="coaches-section" className="px-4 sm:px-8 pt-3">
          <div className="bg-gray-900 border border-gray-800 rounded-2xl p-4">
            <button type="button" onClick={() => setShowCoaches(!showCoaches)} aria-expanded={showCoaches}
              className="w-full flex items-center justify-between text-left">
              <p className="text-xs text-gray-500 uppercase tracking-wider">{sw.many} <span className="normal-case text-gray-600">({activeCoaches.length} active)</span></p>
              <span className={`text-gray-500 text-sm transition-transform inline-block ${showCoaches ? 'rotate-180' : ''}`}>▾</span>
            </button>
            {showCoaches && (
              <div className="mt-3">
                <p className="text-xs text-gray-500 mb-3">{sw.many} see {ptWord(businessType)} and plans only: no payments, leads or settings.</p>
                {senseiCap != null && (
                  // Plan's sensei limit (v3): turned-off logins don't count
                  <p className={`text-xs mb-3 ${senseiSlotsLeft({ sensei_limit: senseiCap }, activeCoaches.length) === 0 ? 'text-amber-400' : 'text-gray-400'}`} data-testid="sensei-limit">
                    {activeCoaches.length} of {senseiCap} {sw.one.toLowerCase()} login{senseiCap === 1 ? '' : 's'} used
                  </p>
                )}
                {coaches.length === 0 ? (
                  <p className="text-sm text-gray-400 mb-3">No {sw.many.toLowerCase()} yet.</p>
                ) : (
                  <ul className="space-y-2 mb-3">
                    {coaches.map(c => {
                      const today = (recent?.sessions || []).filter(s => s.session_date === todayIso && s.logged_by === c.id).length
                      // Phone logins (lib/phone.ts loginEmailFor) vs email logins
                      const phoneLogin = !c.email || isPhoneLogin(c.email)
                      if (editCoach?.id === c.id) return (
                        <li key={c.id} className="bg-gray-800 rounded-xl px-3 py-3 space-y-2">
                          <div className="grid grid-cols-2 gap-2">
                            <input type="text" placeholder={`${sw.one} name`} aria-label={`${sw.one} name`}
                              value={editCoach.full_name}
                              onChange={e => setEditCoach({ ...editCoach, full_name: e.target.value })}
                              className="bg-gray-900 text-white rounded-lg px-3 py-2 outline-none focus:ring-2 focus:ring-white border border-gray-700 text-sm" />
                            <input type="tel" placeholder={phoneLogin ? `Phone (${phoneHint(country ?? 'IN')})` : 'Phone (optional)'} aria-label="Phone"
                              value={editCoach.phone}
                              onChange={e => setEditCoach({ ...editCoach, phone: e.target.value })}
                              className="bg-gray-900 text-white rounded-lg px-3 py-2 outline-none focus:ring-2 focus:ring-white border border-gray-700 text-sm" />
                          </div>
                          {phoneLogin && editCoach.phone.trim() !== (c.phone || '') && !!splitE164(editCoach.phone, country) && splitE164(editCoach.phone, country)?.local !== splitE164(c.phone, country)?.local && (
                            <p className="text-[11px] text-amber-300">They log in with their phone: the new number becomes their login. Their password doesn&apos;t change.</p>
                          )}
                          {photosOn && (
                            <PhotoPicker profileId={c.id} url={c.photo_url} name={c.full_name} testId={`coach-photo-${c.id}`}
                              onChange={url => setCoaches(list => list.map(x => x.id === c.id ? { ...x, photo_url: url } : x))} />
                          )}
                          {editCoachError && <p className="text-xs text-red-400">{editCoachError}</p>}
                          <div className="flex gap-2">
                            <button type="button" onClick={handleSaveCoach} disabled={savingEditCoach}
                              className="flex-1 bg-white hover:bg-gray-100 text-gray-900 text-sm font-medium py-2 rounded-lg transition disabled:opacity-50">
                              {savingEditCoach ? 'Saving...' : 'Save'}
                            </button>
                            <button type="button" onClick={() => setEditCoach(null)}
                              className="px-4 border border-gray-700 rounded-lg text-gray-400 hover:bg-gray-700 text-sm transition">
                              Cancel
                            </button>
                          </div>
                        </li>
                      )
                      if (resetCoach?.id === c.id) return (
                        <li key={c.id} className="bg-gray-800 rounded-xl px-3 py-3 space-y-2">
                          <p className="text-sm text-white">New password for {c.full_name}</p>
                          <p className="text-[11px] text-gray-500">
                            They log in with {c.email && !isPhoneLogin(c.email) ? c.email : `their phone ${displayPhone(c.phone, country)}`}. Tell them the new password; they can change it after logging in.
                          </p>
                          <input type="text" placeholder="New password (min 6)" aria-label="New password" autoComplete="new-password"
                            value={resetCoach.password}
                            onChange={e => setResetCoach({ ...resetCoach, password: e.target.value, error: '' })}
                            className="w-full bg-gray-900 text-white rounded-lg px-3 py-2 outline-none focus:ring-2 focus:ring-white border border-gray-700 text-sm" />
                          {resetCoach.error && <p className="text-xs text-red-400">{resetCoach.error}</p>}
                          <div className="flex gap-2">
                            <button type="button" onClick={handleResetCoachPassword} disabled={resetCoach.saving}
                              className="flex-1 bg-white hover:bg-gray-100 text-gray-900 text-sm font-medium py-2 rounded-lg transition disabled:opacity-50">
                              {resetCoach.saving ? 'Resetting...' : 'Reset password'}
                            </button>
                            <button type="button" onClick={() => setResetCoach(null)}
                              className="px-4 border border-gray-700 rounded-lg text-gray-400 hover:bg-gray-700 text-sm transition">
                              Cancel
                            </button>
                          </div>
                        </li>
                      )
                      return (
                        <li key={c.id} className="flex items-center justify-between gap-3 bg-gray-800 rounded-xl px-3 py-2.5">
                          <div className="min-w-0 flex items-center gap-3">
                          {photosOn && <StaffAvatar url={c.photo_url} name={c.full_name} size="sm" />}
                          <div className="min-w-0">
                            <p className={`text-sm truncate ${c.archived_at ? 'text-gray-500' : 'text-white'}`}>{c.full_name}</p>
                            <p className="text-xs text-gray-500 truncate">
                              {c.email && !isPhoneLogin(c.email) ? c.email : displayPhone(c.phone, country)}
                              {/* Not for dojos: senseis tap attendance, nothing to tally */}
                              {!c.archived_at && !dojo && ` · ${today} session${today === 1 ? '' : 's'} today`}
                            </p>
                          </div>
                          </div>
                          <div className="flex items-center gap-2 shrink-0">
                            {/* Coach profile (17 Dec): read-only here, the coach owns it. Gyms only (not senseis) */}
                            {!c.archived_at && !dojo && (
                              <button type="button" data-nav data-testid={`coach-profile-${c.id}`} onClick={() => router.push(`/company/coaches/${c.id}`)}
                                className="text-xs text-gray-300 hover:text-white transition">
                                Profile
                              </button>
                            )}
                            <button type="button" onClick={() => { setEditCoachError(''); setResetCoach(null); setEditCoach({ id: c.id, full_name: c.full_name, phone: c.phone || '', phoneLogin }) }}
                              className="text-xs text-orange-400 hover:text-orange-300 transition">
                              Edit
                            </button>
                            {!c.archived_at && (
                              <button type="button" onClick={() => { setEditCoach(null); setResetCoach({ id: c.id, password: '', saving: false, error: '' }) }}
                                className="text-xs text-gray-300 hover:text-white transition">
                                Password
                              </button>
                            )}
                            <span className={`text-[11px] px-2 py-0.5 rounded-full ${c.archived_at ? 'bg-gray-700 text-gray-400' : 'bg-green-950 text-green-400 border border-green-900'}`}>
                              {c.archived_at ? 'Off' : 'Active'}
                            </span>
                            <button type="button" onClick={() => handleToggleCoach(c)}
                              className={`text-xs transition ${c.archived_at ? 'text-green-400 hover:text-green-300' : 'text-red-400 hover:text-red-300'}`}>
                              {c.archived_at ? 'Turn on' : 'Turn off'}
                            </button>
                          </div>
                        </li>
                      )
                    })}
                  </ul>
                )}
                <div className="grid grid-cols-2 gap-2 mb-2">
                  <input type="text" placeholder={`${sw.one} name`}
                    value={newCoach.full_name}
                    onChange={e => setNewCoach({ ...newCoach, full_name: e.target.value })}
                    className="col-span-2 bg-gray-800 text-white rounded-lg px-3 py-2 outline-none focus:ring-2 focus:ring-white border border-gray-700 text-sm placeholder-gray-600" />
                  {(country ?? 'IN') !== 'IN' && (
                    <>
                      <input type="email" placeholder="Email (or leave empty: phone login)" autoComplete="off"
                        value={newCoach.email}
                        onChange={e => setNewCoach({ ...newCoach, email: e.target.value })}
                        className="col-span-2 bg-gray-800 text-white rounded-lg px-3 py-2 outline-none focus:ring-2 focus:ring-white border border-gray-700 text-sm placeholder-gray-600" />
                      {newCoach.email.trim() && (
                        <input type="text" placeholder="Password (min 6)" autoComplete="new-password"
                          value={newCoach.password}
                          onChange={e => setNewCoach({ ...newCoach, password: e.target.value })}
                          className="col-span-2 bg-gray-800 text-white rounded-lg px-3 py-2 outline-none focus:ring-2 focus:ring-white border border-gray-700 text-sm placeholder-gray-600" />
                      )}
                    </>
                  )}
                  {/* Full row: next to the name, the country-code picker left the number box too narrow on phones */}
                  <div className="col-span-2 flex gap-2 min-w-0">
                    <CountryCodePicker value={newCoach.phone_country || (country ?? 'IN')}
                      onChange={c => setNewCoach({ ...newCoach, phone_country: c })} className="py-2" />
                    <input type="tel"
                      placeholder={(country ?? 'IN') !== 'IN' && newCoach.email.trim() ? 'Phone (optional)' : `Phone (${phoneHint(newCoach.phone_country || (country ?? 'IN'))})`}
                      value={newCoach.phone}
                      onChange={e => setNewCoach({ ...newCoach, phone: e.target.value })}
                      className="w-full min-w-0 bg-gray-800 text-white rounded-lg px-3 py-2 outline-none focus:ring-2 focus:ring-white border border-gray-700 text-sm placeholder-gray-600" />
                  </div>
                </div>
                {coachMessage && (
                  <p className={`text-xs mb-2 ${coachMessage.startsWith('Error') ? 'text-red-400' : 'text-green-400'}`}>{coachMessage}</p>
                )}
                <button type="button" onClick={handleAddCoach} data-testid="add-coach"
                  disabled={savingCoach || senseiSlotsLeft({ sensei_limit: senseiCap }, activeCoaches.length) === 0}
                  className="w-full bg-gray-800 hover:bg-gray-700 text-gray-300 text-sm py-2 rounded-xl border border-gray-700 transition disabled:opacity-50">
                  {savingCoach ? 'Adding...' : `+ Add ${sw.one.toLowerCase()}`}
                </button>
                {senseiCap != null && senseiSlotsLeft({ sensei_limit: senseiCap }, activeCoaches.length) === 0 && (
                  <p className="text-xs text-amber-400 mt-1.5" data-testid="sensei-limit-reached">{senseiLimitMessage(senseiCap)}</p>
                )}
                <p className="text-xs text-gray-600 mt-1.5">
                  {(country ?? 'IN') === 'IN'
                    ? `${sw.many} log in with their phone. Default password is their phone number.`
                    : `With an email, ${sw.many.toLowerCase()} log in with it and the password you set. Without one, they log in with their phone (with the country code); default password is their phone number.`}
                </p>
              </div>
            )}
          </div>
        </div>
  ) : null
  // Tap = /company/billing (plan + CoachBoard payments, read-only). Also shown with no end date once a payment exists
  // Managers (8 Dec, #125): the owner adds / turns off managers and picks what each may do. Owner only; gyms and
  // solo dojos (12 Dec), not other individual coaches (managersAllowed)
  const managersSection = myRole === 'company_admin' && managersOk && companyId ? (
    <ManagersSection companyId={companyId} country={country} partnerLimit={partnerLimit}
      word={managerWord.one} words={managerWord.many} onToast={showToast} fees={fees} />
  ) : null
  const subscriptionStatus = !can('money') ? null : trialInfo?.trial_end ? (
        <div className="px-4 sm:px-8 pt-3">
          {(() => {
            // days left including today; 0 or less means the end date has passed
            const days = trialDaysLeft() ?? 0
            const overdue = days <= 0
            const expiry = formatDate(trialInfo.trial_end, country, 'medium')
            const color = overdue ? 'text-red-400' : days <= 20 ? 'text-amber-400' : 'text-green-400'
            const borderColor = overdue ? 'border-red-900/50' : days <= 20 ? 'border-amber-900/50' : 'border-gray-800'
            return (
              <button type="button" onClick={() => router.push('/company/billing')} data-testid="plan-card"
                className={`w-full text-left bg-gray-900 border ${borderColor} hover:border-gray-600 rounded-2xl px-5 py-3.5 flex items-center justify-between`}>
                <div>
                  <p className="text-xs text-gray-500 uppercase tracking-wider">CoachBoard Plan</p>
                  <p className="text-sm text-white mt-0.5">
                    {trialInfo.is_trial ? 'Trial' : 'Subscription'} · expires {expiry}
                  </p>
                  <p className="text-xs text-gray-500 mt-0.5">
                    {paidUntilDate ? `Paid until ${formatDate(paidUntilDate, country, 'medium')} · ` : ''}<span className="text-orange-400">Payments →</span>
                  </p>
                </div>
                <div className="text-right">
                  <p className={`text-2xl font-bold ${color}`}>{overdue ? 1 - days : days}</p>
                  <p className="text-xs text-gray-500">{overdue ? (1 - days === 1 ? 'day overdue' : 'days overdue') : days === 1 ? 'day left (last day)' : 'days left'}</p>
                </div>
              </button>
            )
          })()}
        </div>
  ) : paidUntilDate ? (
        <div className="px-4 sm:px-8 pt-3">
          <button type="button" onClick={() => router.push('/company/billing')} data-testid="plan-card"
            className="w-full text-left bg-gray-900 border border-gray-800 hover:border-gray-600 rounded-2xl px-5 py-3.5">
            <p className="text-xs text-gray-500 uppercase tracking-wider">CoachBoard Plan</p>
            <p className="text-sm text-white mt-0.5">Paid until {formatDate(paidUntilDate, country, 'medium')}</p>
            <p className="text-xs text-orange-400 mt-0.5">Payments →</p>
          </button>
        </div>
  ) : null
  const planBreakdown = (
      <div className="px-4 sm:px-8 pt-3">
        <div className="bg-gray-900 border border-gray-800 rounded-2xl p-4">
          {/* Collapsed by default so the member list sits higher on phones */}
          <button type="button" onClick={() => setShowPlanBreakdown(!showPlanBreakdown)} aria-expanded={showPlanBreakdown}
            className="w-full flex items-center justify-between text-left">
            <p className="text-xs text-gray-500 uppercase tracking-wider">Plan Breakdown <span className="normal-case text-gray-600">(active + expiring)</span></p>
            <span className={`text-gray-500 text-sm transition-transform inline-block ${showPlanBreakdown ? 'rotate-180' : ''}`}>▾</span>
          </button>
          {showPlanBreakdown && <div className="mt-3">{(() => {
            const activeMemberships = clients
              .filter(c => ['active', 'expiring'].includes(statusOf(c)))
              .map(c => latestMembership(c.memberships)!)
            const total = activeMemberships.length
            const planOrder = ['1 Month', '3 Months', '6 Months', '1 Year']
            const planColors: Record<string, string> = {
              '1 Month': 'bg-blue-500', '3 Months': 'bg-teal-500',
              '6 Months': 'bg-green-500', '1 Year': 'bg-emerald-400'
            }
            const counts = planOrder.map(plan => ({
              plan,
              count: activeMemberships.filter(m => m.plan_type === plan).length
            })).filter(p => p.count > 0)
            if (total === 0) return <p className="text-xs text-gray-600">No active {mw.many.toLowerCase()} yet.</p>
            return (
              <div className="space-y-2.5">
                {counts.map(({ plan, count }) => {
                  const pct = Math.round((count / total) * 100)
                  return (
                    <div key={plan} className="flex items-center gap-3">
                      <p className="text-xs text-gray-400 w-20 flex-shrink-0">{plan}</p>
                      <div className="flex-1 bg-gray-800 rounded-full h-2">
                        <div className={`h-2 rounded-full ${planColors[plan] || 'bg-gray-500'}`}
                          style={{ width: `${pct}%` }} />
                      </div>
                      <p className="text-xs text-gray-400 w-16 text-right flex-shrink-0">{count} <span className="text-gray-600">({pct}%)</span></p>
                    </div>
                  )
                })}
              </div>
            )
          })()}</div>}
        </div>
      </div>
  )
  const membersTable = (
      <div id="members-list" className="px-4 sm:px-8 py-6 scroll-mt-2">


        {/* Members Table */}
        <div className="bg-gray-900 border border-gray-800 rounded-2xl overflow-hidden">

          {/* Table toolbar */}
          <div className="px-4 sm:px-6 pt-4 pb-3 border-b border-gray-800 space-y-3">
            <div className="flex flex-wrap justify-between items-center gap-3">
              {attendanceMode ? (
                // Dojo home: "Students · 45" and the places used (the slots testid moves here with its attributes)
                <div className="flex items-baseline gap-2">
                  <h2 className="font-semibold text-white text-sm sm:text-base">{mw.many} · {branchClients.length}</h2>
                  <span data-testid="slots" data-used={clients.length} data-limit={clientLimit} className="text-xs text-gray-500">{clients.length} of {clientLimit} places</span>
                </div>
              ) : (
                <h2 className="font-semibold text-white text-sm sm:text-base">{mw.many} — {companyName}</h2>
              )}
              <div className="flex gap-1 flex-wrap">
                {(['all', 'active', ...(fees ? ['expiring' as const, 'expired' as const] : []), ...(holdMap ? ['on_hold' as const] : [])] as const).map(f => (
                  <button key={f} onClick={() => setActiveFilter(f)} data-testid={f === 'on_hold' ? 'members-filter-on-hold' : `members-filter-${f}`}
                    className={`text-xs px-2.5 py-1.5 rounded-lg transition font-medium ${
                      activeFilter === f ? 'bg-white text-gray-900' : 'text-gray-500 hover:bg-gray-800 hover:text-white'
                    }`}>
                    {f === 'on_hold' ? 'On hold' : f.charAt(0).toUpperCase() + f.slice(1)}
                    {f !== 'all' && (
                      <span className="ml-1 text-xs opacity-60">({statusCounts[f]})</span>
                    )}
                  </button>
                ))}
                <button data-testid="members-filter-archived" onClick={() => setActiveFilter('archived')}
                  className={`text-xs px-2.5 py-1.5 rounded-lg transition font-medium ${
                    activeFilter === 'archived' ? 'bg-white text-gray-900' : 'text-gray-500 hover:bg-gray-800 hover:text-white'
                  }`}>
                  Archived
                  {archivedCount > 0 && (
                    <span className="ml-1 text-xs opacity-60">({archivedCount})</span>
                  )}
                </button>
              </div>
            </div>
            {/* Dojo: branch chips (the list and tab counts follow the chosen branch) */}
            {/* (On the dojo home the branch switcher sits in the header instead) */}
            {branchChips.length > 0 && !attendanceMode && (
              <div className="flex gap-1.5 flex-wrap" role="group" aria-label="Branch">
                {[{ id: 'all', label: 'All branches', n: clients.length },
                  ...branchChips.map(b => ({ id: b.id, label: b.name + (b.is_archived ? ' (archived)' : ''), n: clients.filter(c => c.branch_id === b.id).length })),
                  ...(noBranchCount > 0 ? [{ id: 'none', label: 'No branch', n: noBranchCount }] : [])].map(chip => (
                  <button key={chip.id} type="button" onClick={() => { setBranchFilter(chip.id); rememberBranch(chip.id) }} aria-pressed={branchFilter === chip.id}
                    className={`text-xs px-3 py-1.5 rounded-full border transition ${branchFilter === chip.id ? 'bg-orange-500 border-orange-500 text-white' : 'bg-gray-900 border-gray-700 text-gray-300 hover:border-gray-500'}`}>
                    {chip.label} <span className={branchFilter === chip.id ? 'text-orange-100' : 'text-gray-500'}>{chip.n}</span>
                  </button>
                ))}
              </div>
            )}
            <div className="relative">
              <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor"
                className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-500 pointer-events-none">
                <path strokeLinecap="round" strokeLinejoin="round" d="M21 21l-5.197-5.197m0 0A7.5 7.5 0 105.196 15.803 7.5 7.5 0 0015.803 15.803z" />
              </svg>
              <input
                type="text"
                placeholder={attendanceMode ? `${mw.one} or parent · name or phone` : isDojo(businessType) ? 'Search students by name or phone...' : 'Search by name or phone...'}
                value={searchQuery}
                onChange={e => setSearchQuery(e.target.value)}
                className="w-full bg-gray-800 text-white rounded-lg pl-9 pr-4 py-2 outline-none focus:ring-2 focus:ring-white border border-gray-700 text-sm placeholder-gray-600"
              />
              {searchQuery && (
                <button onClick={() => setSearchQuery('')}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-gray-500 hover:text-gray-300 transition">
                  <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor" className="w-4 h-4">
                    <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
                  </svg>
                </button>
              )}
            </div>
          </div>

          {loading ? (
            <div className="divide-y divide-gray-800" aria-busy="true">
              <span className="sr-only" role="status">Loading {mw.many.toLowerCase()}…</span>
              {[0, 1, 2, 3, 4].map(i => (
                <div key={i} className="px-4 sm:px-6 py-4 flex items-center gap-3">
                  <div className="w-9 h-9 rounded-full bg-gray-800 animate-pulse shrink-0" />
                  <div className="flex-1 space-y-2">
                    <div className="h-3.5 w-1/3 rounded bg-gray-800 animate-pulse" />
                    <div className="h-3 w-1/4 rounded bg-gray-800/70 animate-pulse" />
                  </div>
                  <div className="h-6 w-16 rounded-full bg-gray-800 animate-pulse" />
                </div>
              ))}
            </div>
          ) : filteredClients.length === 0 ? (
            <div data-testid="page-company" className="px-6 py-12 text-center text-gray-500 text-sm">
              {activeFilter === 'archived'
                ? `No archived ${mw.many.toLowerCase()}.`
                : clients.length === 0
                ? `No ${mw.many.toLowerCase()} yet. Add your first one!`
                : searchQuery.trim()
                ? `No ${mw.many.toLowerCase()} match "${searchQuery}".`
                : `No ${activeFilter} ${mw.many.toLowerCase()}.`}
            </div>
          ) : (
            <div data-testid="page-company" className="overflow-x-auto">{/* safety net: a long name never pushes Action off screen */}
            <table className="w-full">
              <thead>
                <tr className="text-xs text-gray-500 uppercase tracking-wider border-b border-gray-800">
                  <th className="px-4 sm:px-6 py-3 text-left font-medium">{mw.one}</th>
                  {fees && <th className="hidden sm:table-cell px-4 py-3 text-left font-medium">Plan</th>}
                  {canFees && <th className="hidden sm:table-cell px-4 py-3 text-left font-medium">Fee</th>}
                  {fees && <th className="hidden lg:table-cell px-4 py-3 text-left font-medium">Start → End</th>}
                  <th className="hidden sm:table-cell px-4 py-3 text-left font-medium">Status</th>
                  {fees && <th className="hidden lg:table-cell px-4 py-3 text-left font-medium">Days Left</th>}
                  <th className="px-3 sm:px-4 py-3 text-right sm:text-left font-medium">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-800">
                {filteredClients.map((client, index) => {
                  const m = latestMembership(client.memberships)
                  const status = activeFilter === 'archived' ? membershipStatus(m) : statusOf(client)
                  const days = m ? daysLeft(m.end_date) : null
                  const hold = status === 'on_hold' ? holdMap?.[client.id] : null
                  const holdBack = hold ? expectedBackText(hold, todayIsoNow, country) : null
                  const statusText = hold ? `On hold · ${holdLength(hold, todayIsoNow).label}` : status.charAt(0).toUpperCase() + status.slice(1)

                  const statusStyle = {
                    active:   { badge: 'bg-green-900/50 text-green-400',  dot: 'bg-green-500',  bar: 'bg-green-500',  days: 'text-green-400'  },
                    expiring: { badge: 'bg-amber-900/50 text-amber-400',  dot: 'bg-amber-500',  bar: 'bg-amber-500',  days: 'text-amber-400'  },
                    expired:  { badge: 'bg-red-900/50 text-red-400',      dot: 'bg-red-500',    bar: 'bg-red-500',    days: 'text-red-400'    },
                    none:     { badge: 'bg-gray-800 text-gray-500',       dot: 'bg-gray-600',   bar: 'bg-gray-700',   days: 'text-gray-500'   },
                    on_hold:  { badge: holdBack?.overdue ? 'bg-orange-900/50 text-red-400' : 'bg-orange-900/50 text-orange-300', dot: 'bg-orange-500', bar: 'bg-orange-500', days: 'text-orange-300' },
                  }[status]

                  const actionStyle = {
                    active:   { label: 'View',      cls: 'border-gray-700 text-gray-400 hover:bg-gray-800'         },
                    expiring: { label: 'Remind',    cls: 'border-amber-700 text-amber-400 hover:bg-amber-900/30'   },
                    expired:  { label: 'Follow Up', cls: 'border-red-800 text-red-400 hover:bg-red-900/30'         },
                    none:     { label: 'View',      cls: 'border-gray-700 text-gray-400 hover:bg-gray-800'         },
                    on_hold:  { label: 'View',      cls: 'border-gray-700 text-gray-400 hover:bg-gray-800'         },
                  }[status]

                  // Dojos only: fee due today or within 7 days and a parent WhatsApp number → "Send reminder" to the parent
                  // (lib/guardian.ts feeReminder). Otherwise the row keeps its usual Remind / Follow Up / View button.
                  const fee = dojo && status === 'expiring' && m
                    ? feeReminder({ student: client, dueDate: m.end_date, daysLeft: days, amount: m.amount_paid,
                        currency: m.currency || currency, dojoName: companyName, country, upiId })
                    : null

                  // The link comes from reminderUrl (above): the same one the dojo home's Fees card opens
                  const handleAction = () => {
                    const url = reminderUrl(client)
                    if (url) window.open(url, '_blank')
                    else openClient(client.id)
                  }

                  return (
                    <tr key={client.id}
                      data-testid="member-row" data-name={client.full_name}
                      className={`transition cursor-pointer ${openingClientId === client.id
                        ? 'bg-orange-500/10 outline outline-1 -outline-offset-1 outline-orange-500/60'
                        : openingClientId ? 'opacity-50' : 'hover:bg-gray-800/50 active:bg-gray-800'}`}
                      aria-busy={openingClientId === client.id}
                      onMouseEnter={() => router.prefetch(`/company/client/${client.id}`)}
                      onTouchStart={() => router.prefetch(`/company/client/${client.id}`)}
                      data-nav
                      onClick={() => openClient(client.id)}>
                      <td className="px-4 sm:px-6 py-4">
                        <div className="flex items-center gap-3">
                          <div className={`w-8 h-8 sm:w-9 sm:h-9 ${avatarColor(index)} rounded-full flex items-center justify-center flex-shrink-0`}>
                            <span className="text-white text-xs sm:text-sm font-bold">{initials(client.full_name)}</span>
                          </div>
                          <div>
                            <div className="flex flex-wrap items-center gap-1.5">
                              {/* Dojo home: the belt colour dot before the name; its name starts the second line */}
                              {beltsOn && attendanceMode && <BeltChip rank={beltById[client.current_rank_id || '']} dotOnly />}
                              <p className="font-medium text-white text-sm">{client.full_name}</p>
                              {beltsOn && !attendanceMode && <BeltChip rank={beltById[client.current_rank_id || '']} showNone={activeFilter !== 'archived'} />}
                              {canFees && activeFilter !== 'archived' && balancesOf(client.memberships, paidMap).length > 0 && (
                                <span data-testid="row-balance" className="text-[10px] font-medium bg-amber-950 text-amber-300 border border-amber-800 px-1.5 py-0.5 rounded-full leading-none">Balance</span>
                              )}
                              {client.client_type === 'pt' && !dojo && (
                                <span className="text-xs bg-purple-900/50 text-purple-400 border border-purple-800 px-1.5 py-0.5 rounded-full leading-none">PT</span>
                              )}
                              {selfTrainingGym && client.client_type !== 'pt' && client.self_training === true && !dojo && (
                                <span className="text-xs bg-teal-900/50 text-teal-300 border border-teal-800 px-1.5 py-0.5 rounded-full leading-none" data-testid="badge-self">Self</span>
                              )}
                              {!coachCompany && client.primary_coach_id && coachById[client.primary_coach_id] && (
                                <span className="text-[11px] text-gray-500 leading-none">{sw.one}: {coachById[client.primary_coach_id].full_name.trim().replace(/^(coach|sensei)\s+/i, '').split(/\s+/)[0]}</span>
                              )}
                              {/* Phones: status sits here (the Status column shows from tablet width up). No membership saved: "No plan" */}
                              {activeFilter !== 'archived' && (
                                <span className={`sm:hidden inline-flex items-center gap-1 text-[10px] font-medium px-1.5 py-0.5 rounded-full leading-none ${statusStyle.badge}`}>
                                  <span className={`w-1.5 h-1.5 rounded-full ${statusStyle.dot}`} />
                                  {m || hold || !fees ? statusText : 'No plan'}
                                </span>
                              )}

                            </div>
                            {openingClientId === client.id ? (
                              <p className="text-xs text-orange-400 flex items-center gap-1.5" role="status">
                                <span className="inline-block w-3 h-3 rounded-full border-2 border-orange-400 border-t-transparent animate-spin" aria-hidden="true" />
                                Opening…
                              </p>
                            ) : (
                              <>
                              {(() => {
                                // Dojos: the student's age (from the date of birth, lib/member-dates.ts) on the second line
                                const age = dojo ? ageText(ageOf(client, localDateIso())) : ''
                                if (beltsOn && attendanceMode) {
                                  // Dojo home: the belt in words (text, not colour alone), then the age and the parent
                                  const belt = beltById[client.current_rank_id || '']
                                  const lead = belt ? beltLabel(belt) : activeFilter !== 'archived' ? <span className="text-gray-600">No belt</span> : null
                                  const rest = [age, client.guardian_name ? `Parent: ${client.guardian_name}` : ''].filter(Boolean).join(' · ')
                                  return (
                                    <p className="text-xs text-gray-400">
                                      {lead}{lead && rest ? ' · ' : ''}{rest}
                                    </p>
                                  )
                                }
                                const line = [age, client.guardian_name ? `Parent: ${client.guardian_name}` : ''].filter(Boolean).join(' · ')
                                return line ? <p className="text-xs text-gray-400">{line}</p> : null
                              })()}
                              {certHitById[client.id] && (
                                <p className="text-xs text-orange-300" data-testid="cert-match">{certificateSearchLine(certHitById[client.id], beltRanks, country)}</p>
                              )}
                              {activeFilter === 'archived' && client.left_on && (
                                <p className="text-xs text-gray-500" data-testid="member-left">Left {formatDate(client.left_on, country, 'monthYear')}</p>
                              )}
                              {dojo && batchesOn && (client.branch_id || client.batch_id) && (
                                <p className="text-xs text-gray-500">{homeBatchLine(branchById[client.branch_id || ''] || (client.batch_id ? branchById[batchById[client.batch_id]?.branch_id || ''] : null), batchById[client.batch_id || ''], country)}</p>
                              )}
                              <p className="text-xs text-gray-500">
                                {displayPhone(client.phone, country) || shownEmail(client.email) || (usernameOf(client.email) ? `Username ${usernameOf(client.email)}` : '')}
                                {/* PT plan progress this week, on the second line so the row stays phone-width */}
                                {trainModule && client.client_type === 'pt' && (() => {
                                  const a = weekAdherence[client.id]
                                  if (!a) return null
                                  if (a === 'no-plan') return dojo ? null : <span className="whitespace-nowrap text-amber-400/80"> · no plan</span>
                                  // "Mark today" lives on the Training card (#44), not on each row
                                  return (
                                    <span className={`whitespace-nowrap font-semibold ${pctColor(pct(a))}`} title={`${a.done} of ${a.planned} workout days done this week`}>
                                      {' '}· {a.done}/{a.planned} this wk
                                    </span>
                                  )
                                })()}
                              </p>
                              </>
                            )}
                          </div>
                        </div>
                      </td>
                      {fees && <td className="hidden sm:table-cell px-4 py-4 text-sm text-gray-300">{m?.plan_type || '—'}</td>}
                      {canFees && <td className="hidden sm:table-cell px-4 py-4 text-sm font-medium text-white">
                        {m ? formatMoney(Number(m.amount_paid), currency === null ? null : (m.currency || currency)) : '—'}
                      </td>}
                      {fees && <td className="hidden lg:table-cell px-4 py-4 text-sm text-gray-400">
                        {m ? `${fmtDate(m.start_date, country)} → ${fmtDate(m.end_date, country)}` : '—'}
                      </td>}
                      <td className="hidden sm:table-cell px-4 py-4">
                        {activeFilter === 'archived' ? (
                          <span className="inline-flex items-center gap-1.5 text-xs font-medium px-2.5 py-1 rounded-full bg-gray-800 text-gray-400">
                            <span className="w-1.5 h-1.5 rounded-full bg-gray-500" />
                            Archived
                          </span>
                        ) : m || hold || !fees ? (
                          <span data-testid={hold ? 'row-hold-chip' : undefined} className={`inline-flex items-center gap-1.5 text-xs font-medium px-2.5 py-1 rounded-full ${statusStyle.badge}`}>
                            <span className={`w-1.5 h-1.5 rounded-full ${statusStyle.dot}`} />
                            {statusText}{holdBack?.overdue ? ' · overdue' : ''}
                          </span>
                        ) : (
                          <span className={`inline-flex items-center gap-1.5 text-xs font-medium px-2.5 py-1 rounded-full ${statusStyle.badge}`}>
                            <span className={`w-1.5 h-1.5 rounded-full ${statusStyle.dot}`} />
                            No plan
                          </span>
                        )}
                      </td>
                      {fees && <td className="hidden lg:table-cell px-4 py-4">
                        {days !== null && m ? (
                          <div>
                            <p className={`text-sm font-semibold mb-1 ${statusStyle.days}`}>
                              {days === 0 ? 'Last day' : `${days} day${Math.abs(days) === 1 ? '' : 's'}`}
                            </p>
                            <div className="w-20 bg-gray-700 rounded-full h-1.5">
                              <div className={`h-1.5 rounded-full ${statusStyle.bar}`}
                                style={{ width: `${elapsedPct(m)}%` }} />
                            </div>
                          </div>
                        ) : <span className="text-gray-600 text-sm">—</span>}
                      </td>}
                      <td className="px-3 sm:px-4 py-4 text-right sm:text-left whitespace-nowrap" onClick={e => e.stopPropagation()}>
                        {activeFilter === 'archived' ? (!can('members') ? null :
                          <button
                            onClick={() => handleRestoreClient(client.id)}
                            className="text-xs px-3 py-1.5 rounded-lg border transition font-medium border-green-800 text-green-400 hover:bg-green-900/30">
                            Restore
                          </button>
                        ) : (
                          <div className="flex flex-col sm:flex-row items-end sm:items-center gap-1.5">
                          {/* Paid: a due, expired or first fee (Payments v1, #139) */}
                          {fees && can('members') && ['expiring', 'expired', 'none'].includes(status) && (
                            <button type="button" data-testid="row-paid" onClick={() => openPaid([client])} aria-label={`Fee received from ${client.full_name}`}
                              className="text-xs px-3 py-1.5 rounded-lg border border-gray-600 text-gray-200 hover:bg-gray-800 transition font-medium">
                              Paid
                            </button>
                          )}
                          <button
                            onClick={handleAction}
                            className={`text-xs px-3 py-1.5 rounded-lg border transition font-medium ${fee ? 'border-green-700 text-green-400 hover:bg-green-900/30' : actionStyle.cls}`}>
                            {fee ? 'Send reminder' : actionStyle.label}
                          </button>
                          </div>
                        )}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
            </div>
          )}
        </div>
      </div>
  )

  // ---- Gym home (not the dojo home): ⋯ menu + Manage area (8 Dec, same pattern as app/company/dojo-home.tsx) ----
  const scrollToGymId = (id: string) => {
    // After the section has rendered
    setTimeout(() => document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 60)
  }
  // Stat cards → that tab of the member list
  const showMembers = (f: 'expiring' | 'expired' | 'on_hold') => { setActiveFilter(f); scrollToGymId('members-list') }
  const openGymManage = (id: string) => { setGymMenuOpen(false); setGymManageOpen(true); scrollToGymId(id) }
  const gymGo = (path: string) => { setGymMenuOpen(false); router.push(path) }
  const gymMenuItem = (label: string, onClick: () => void, opts: { hint?: string; testId?: string; nav?: boolean } = {}) => (
    <li>
      <button type="button" onClick={onClick} data-testid={opts.testId} {...(opts.nav ? { 'data-nav': true } : {})}
        className="w-full min-h-[44px] flex items-center justify-between gap-3 px-4 py-3 text-left text-sm text-white hover:bg-gray-800 rounded-xl">
        <span>{label}{opts.hint && <span className="block text-xs text-gray-500">{opts.hint}</span>}</span>
        <span className="text-gray-500" aria-hidden="true">→</span>
      </button>
    </li>
  )
  const gymMenuTraining = [
    trainModule && ptCount > 0 && !dojo && gymMenuItem(coachCompany ? 'My day' : 'Today’s schedule', () => gymGo('/company/today'), { hint: coachCompany ? 'Who you’re training today, by time' : 'PT sessions by time and coach', nav: true }),
    trainModule && !dojo && gymMenuItem('Monthly reports', () => gymGo('/company/reports'), { hint: `Review a month, send each ${mw.one.toLowerCase()} their report`, testId: 'link-reports', nav: true }),
    trainModule && !dojo && can('training') && gymMenuItem('Exercise list', () => gymGo('/company/exercises'), { hint: 'Exercises for plans', nav: true }),
    trainModule && !dojo && can('training') && gymMenuItem('Plan templates', () => gymGo('/company/templates'), { hint: 'Ready-made programmes to start a client’s plan', testId: 'link-templates', nav: true }),
    can('leads') && gymMenuItem('Leads', () => gymGo('/company/leads'), { nav: true }),
    dojo && batchesOn && gymMenuItem('Branches & batches', () => gymGo('/company/batches'), { nav: true }),
    beltsOn && gymMenuItem('Belt grading', () => gymGo('/company/grading'), { nav: true }),
  ].filter(Boolean)
  const gymMenuTeam = [
    coachesSection && gymMenuItem(sw.many, () => { setShowCoaches(true); openGymManage('manage-coaches') }, { hint: `${activeCoaches.length} active`, testId: 'menu-coaches' }),
    managersSection && gymMenuItem(managerWord.many, () => openGymManage('manage-managers'), { testId: 'menu-managers' }),
    staffAttOn && can('coaches') && gymMenuItem('Staff attendance', () => gymGo('/company/staff'), { hint: 'Who checked in, shifts, places, school visits', testId: 'menu-staff-attendance', nav: true }),
  ].filter(Boolean)
  const gymMenu = gymMenuOpen ? (
        <div className="fixed inset-0 z-40 bg-black/60 flex items-end justify-center" onClick={() => setGymMenuOpen(false)}>
          <div ref={gymMenuRef} role="dialog" aria-modal="true" aria-label="Menu" data-testid="gym-menu"
            onClick={e => e.stopPropagation()}
            className="w-full max-w-lg bg-gray-900 border-t border-gray-700 rounded-t-2xl px-3 pt-3 pb-6 max-h-[85vh] overflow-y-auto">
            {gymMenuTraining.length > 0 && <>
              <p className="px-4 pt-1 pb-1 text-xs text-gray-500 uppercase tracking-wider">{companyName || mw.many}</p>
              <ul>{gymMenuTraining}</ul>
            </>}
            {gymMenuTeam.length > 0 && <>
              <p className="px-4 pt-3 pb-1 text-xs text-gray-500 uppercase tracking-wider">Team</p>
              <ul>{gymMenuTeam}</ul>
            </>}
            {(canFees || subscriptionStatus) && <>
              <p className="px-4 pt-3 pb-1 text-xs text-gray-500 uppercase tracking-wider">Money</p>
              <ul>
                {canFees && gymMenuItem('Money', () => gymGo('/company/money'), { hint: 'Every payment, still due, CSV', testId: 'menu-money', nav: true })}
                {canFees && gymMenuItem('Revenue & plan breakdown', () => { setGymMenuOpen(false); setShowRevenueDrillIn(true); scrollToGymId('gym-stats') })}
                {subscriptionStatus && gymMenuItem('CoachBoard plan', () => openGymManage('manage-plan'), { hint: 'Days left, payments' })}
              </ul>
            </>}
            <p className="px-4 pt-3 pb-1 text-xs text-gray-500 uppercase tracking-wider">Account</p>
            <ul>
              {gymMenuItem('Settings', () => { setShowSettings(true); openGymManage('manage-settings') }, { hint: settingsHint, testId: 'menu-settings' })}
              <li>
                <button type="button" data-nav onClick={() => { setGymMenuOpen(false); handleLogout() }}
                  className="w-full min-h-[44px] px-4 py-3 text-left text-sm text-red-400 hover:bg-gray-800 rounded-xl">
                  Log out
                </button>
              </li>
            </ul>
            <button type="button" onClick={() => setGymMenuOpen(false)}
              className="w-full min-h-[44px] mt-3 bg-gray-800 hover:bg-gray-700 text-white text-sm rounded-xl">
              Close
            </button>
          </div>
        </div>
  ) : null
  // Manage area: the existing sections, unchanged, collapsed under the member list
  const gymManageNames = [coachesSection && sw.many, managersSection && managerWord.many, subscriptionStatus && 'plan', 'settings'].filter(Boolean).join(', ')
  const gymManage = (
    <>
      <div className="px-4 sm:px-8 pt-1 pb-2">
        <button type="button" data-testid="gym-manage-toggle" onClick={() => setGymManageOpen(!gymManageOpen)} aria-expanded={gymManageOpen}
          className="w-full min-h-[44px] flex items-center justify-between gap-3 text-left text-xs text-gray-500 uppercase tracking-wider border-t border-gray-800 pt-3">
          <span>Manage <span className="normal-case tracking-normal text-gray-600">· {gymManageNames}</span></span>
          <span className={`text-sm transition-transform inline-block ${gymManageOpen ? 'rotate-180' : ''}`} aria-hidden="true">▾</span>
        </button>
      </div>
      {gymManageOpen && (
        <div className="pb-10">
          {coachesSection && <div id="manage-coaches" className="scroll-mt-2">{coachesSection}</div>}
          {managersSection && <div id="manage-managers" className="scroll-mt-2">{managersSection}</div>}
          {fees && !canFees && planBreakdown}
          {subscriptionStatus && <div id="manage-plan" className="scroll-mt-2">{subscriptionStatus}</div>}
          <div id="manage-settings" className="px-4 sm:px-8 pt-3 scroll-mt-2">
            <button type="button" onClick={() => setShowSettings(!showSettings)} aria-expanded={showSettings}
              className="w-full bg-gray-900 border border-gray-800 rounded-2xl px-5 py-3 flex items-center justify-between text-left">
              <span className="text-xs text-gray-500 uppercase tracking-wider">Settings</span>
              <span className={`text-gray-500 text-sm transition-transform inline-block ${showSettings ? 'rotate-180' : ''}`} aria-hidden="true">▾</span>
            </button>
          </div>
          {showSettings && settingsPanel}
        </div>
      )}
    </>
  )

  return (
    <div className="min-h-screen bg-gray-950 text-white">
      {toast && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center px-6 pointer-events-none">
          <div role="status"
            className={`min-w-[280px] max-w-sm text-center px-10 py-6 rounded-2xl text-lg font-semibold shadow-2xl ring-1 ring-black/20 ${toast.kind === 'success' ? 'bg-green-600 text-white' : 'bg-red-600 text-white'}`}>
            {toast.text}
          </div>
        </div>
      )}

      {paidTarget && (
        <PaidSheet target={paidTarget} country={country} currency={currency} allowedCurrencies={multiCountry ? allowedCurrencies : []}
          onClose={maybeSaved => { setPaidTarget(null); if (maybeSaved && companyId) fetchClients(companyId) }}
          onSaved={(_, info) => { setPaidTarget(null); if (info.share) setReceipt({ share: info.share, title: info.text }); else showToast(info.text); if (companyId) fetchClients(companyId) }} />
      )}
      {receipt && <ReceiptSheet share={receipt.share} title={receipt.title} country={country} onClose={closeReceipt} />}
      {formAdded && !receipt && <FormAddedSheet {...formAdded} one={mw.one} onClose={() => setFormAdded(null)} />}

      {confirmBox && (
        <div className="fixed inset-0 z-[55] flex items-center justify-center bg-black/70 px-5" role="dialog" aria-modal="true">
          <div className="w-full max-w-sm bg-gray-900 border border-gray-700 rounded-2xl p-6">
            <p className="text-lg font-semibold text-white">{confirmBox.title}</p>
            <p className="text-sm text-gray-400 mt-2">{confirmBox.body}</p>
            <div className="flex gap-2 mt-6">
              <button autoFocus onClick={() => setConfirmBox(null)}
                className="flex-1 bg-gray-800 hover:bg-gray-700 text-white text-sm py-2.5 rounded-xl transition">
                Cancel
              </button>
              <button onClick={() => { const run = confirmBox.onConfirm; setConfirmBox(null); run() }}
                className="flex-1 bg-red-600 hover:bg-red-500 text-white text-sm font-semibold py-2.5 rounded-xl transition">
                {confirmBox.action}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Dojo with branches, batches and attendance: the dojo home (app/company/dojo-home.tsx). Gyms, solo coaches and a
          dojo before branches keep the dashboard below, section for section */}
      {attendanceMode ? (
        <DojoHome
          companyId={companyId} companyName={companyName} logoUrl={logoUrl}
          roleLabel={staffHead.role} subLine={staffSub} soloCompany={coachCompany} ownerName={staffHead.name} photoUrl={myPhoto} settingsHint={settingsHint}
          businessType={businessType} country={country} currency={currency}
          loading={loading} students={clients} inBranch={inBranch}
          branches={branchList} batches={batchList} branchFilter={branchFilter}
          onBranchChange={id => { setBranchFilter(id); rememberBranch(id) }}
          todaysBatches={todaysBatches} attToday={attToday || []} beltsOn={beltsOn} beltRanks={beltRanks}
          can={{ money: canFees, fees, members: can('members'), leads: can('leads'), training: can('training') }}
          formsWaiting={formsWaiting}
          leadSummary={leadStats?.summary ?? null} monthByCurrency={payments ? thisMonthByCurrency : null}
          reminderUrl={reminderUrl}
          onRefreshFees={async () => (companyId ? fetchClients(companyId, true) : null)}
          holdMap={holdMap}
          allHolds={allHolds}
          paidByPeriod={paidMap}
          onMarkPaid={openPaid}
          onCollectBalance={row => setPaidTarget({ person: row.student, balance: row.balance })}
          onAddStudent={() => { setShowForm(!showForm); setFromLead(null); setMessage('') }}
          onOpenClient={id => openClient(id)}
          onShowTab={tab => setActiveFilter(tab)}
          onLogout={handleLogout}
          banners={<>{subscriptionBanners}{placesLine}{staffAttendanceLine}</>}
          studentList={membersTable}
          manage={{
            senseis: coachesSection,
            onOpenSenseis: () => setShowCoaches(true),
            managers: managersSection,
            managersLabel: managerWord.many,
            staffAttendance: staffAttOn && can('coaches'),
            revenue: canFees ? <><div className="px-4 sm:px-8 pt-3">{thisMonthCard}</div>{showRevenueDrillIn && revenueDrillIn}{planBreakdown}</> : null,
            onOpenRevenue: () => setShowRevenueDrillIn(true),
            plan: subscriptionStatus,
            settings: settingsPanel,
            settingsOpen: showSettings,
            onToggleSettings: open => setShowSettings(open),
          }}
        />
      ) : dojoPending ? (
        // A dojo whose branches / attendance are still loading: a skeleton, not a flash of the gym dashboard
        <div className="px-4 sm:px-8 pt-4 space-y-3" aria-busy="true">
          <span className="sr-only" role="status">Loading…</span>
          {[0, 1, 2].map(n => <div key={n} className="h-24 rounded-2xl bg-gray-900 border border-gray-800 animate-pulse" />)}
        </div>
      ) : (<>
      {/* Header */}
      <div className="bg-gray-900 border-b border-gray-800 px-4 sm:px-8 py-4">
        <div className="flex flex-wrap justify-between items-center gap-3">
          <div className="flex items-center gap-3">
            {myPhoto ? (
              <StaffAvatar url={myPhoto} name={staffHead.name || myName} />
            ) : logoUrl && (
              <img
                src={logoUrl}
                alt={companyName}
                className="w-10 h-10 sm:w-12 sm:h-12 rounded-xl object-cover border border-gray-700"
              />
            )}
          <div>
            <div className="flex items-center gap-2 mb-1">
              <h1 className="text-xl sm:text-2xl font-bold text-white">{staffHead.name || companyName || 'CoachBoard'}</h1>
              <span className="text-xs text-gray-400 bg-gray-800 border border-gray-700 rounded-full px-2.5 py-1 flex items-center gap-1.5">
                <span className="w-1.5 h-1.5 bg-green-500 rounded-full inline-block" />
                {clients.length}
              </span>
            </div>
            <p className="text-xs text-gray-400" data-testid="signed-in-as">{staffSub}</p>
          </div>
          </div>
          <div className="flex items-center gap-2 flex-wrap">
            {/* Settings, Log out, Coaches, reports and the other links live in the ⋯ menu (gymMenu below) */}
            <button type="button" data-testid="gym-menu-open" aria-label="Menu" aria-haspopup="dialog" aria-expanded={gymMenuOpen}
              onClick={() => setGymMenuOpen(true)}
              className="w-9 h-9 sm:w-10 sm:h-10 rounded-lg border border-gray-700 text-gray-300 hover:border-gray-500 hover:text-white flex items-center justify-center text-lg leading-none transition">
              ⋯
            </button>
            {can('members') && <button data-testid="add-member-open"
              onClick={() => { setShowForm(!showForm); setFromLead(null); setMessage('') }}
              className="bg-white hover:bg-gray-100 text-gray-900 text-xs sm:text-sm px-3 sm:px-4 py-1.5 sm:py-2 rounded-lg transition font-medium">
              + Add {mw.one}
            </button>}
          </div>
        </div>
      </div>

      {subscriptionBanners}
      {placesLine}
      {staffAttendanceLine}

      {/* Stat cards. Expiring / Expired open that tab of the list; the expired names (the old amber alert) sit in the
          Expired card and the On hold count (the old On hold card) in the Total card (8 Dec: fewer blocks above the list) */}
      <div id="gym-stats" className="px-4 sm:px-8 pt-5 grid grid-cols-2 lg:grid-cols-4 gap-3 scroll-mt-2">
        <div className="bg-gray-900 border border-gray-800 rounded-2xl p-4">
          <p className="text-xs text-gray-500 uppercase tracking-wider mb-1">Total {mw.many}</p>
          <p className="text-3xl font-bold text-white">{clients.length}</p>
          <p data-testid="slots" data-used={clients.length} data-limit={clientLimit} className="text-xs text-gray-600 mt-1">{clients.length}/{clientLimit} slots{dojo ? '' : ptLimit !== null ? ` · ${ptCount}/${ptLimit} PT` : ptCount > 0 ? ` · ${ptCount} PT` : ''}</p>
          {/* On hold (member_holds): count → the On hold list; red when someone's expected-back day has passed */}
          {holdMap && onHoldClients.length > 0 && (
            <button type="button" data-testid="on-hold-card" onClick={() => showMembers('on_hold')}
              className="block text-left text-xs mt-1 hover:underline">
              <span className="text-orange-300 font-semibold">{onHoldClients.length} on hold</span>
              {holdOverdue.length > 0 && (
                <span className="block text-red-400 mt-0.5">{holdOverdue.length} past expected back: {holdOverdue.slice(0, 3).map(c => c.full_name.split(' ')[0]).join(', ')}{holdOverdue.length > 3 ? ` and ${holdOverdue.length - 3} more` : ''}</span>
              )}
            </button>
          )}
        </div>
        {fees && <>
        <button type="button" data-testid="stat-expiring" onClick={() => showMembers('expiring')}
          className="text-left bg-gray-900 border border-amber-900/50 hover:border-amber-700 rounded-2xl p-4 transition">
          <p className="text-xs text-gray-500 uppercase tracking-wider mb-1">Expiring Soon</p>
          <p className="text-3xl font-bold text-amber-400">{expiringSoonCount}</p>
          <p className="text-xs text-gray-600 mt-1">Within 7 days</p>
          {expiringSoonRevenue > 0 && canFees && (
            <p className="text-xs text-amber-700 mt-0.5">
              {expiringSoonByCurrency.length > 1
                ? formatMoneyByCurrency(expiringSoonByCurrency, currency)
                : formatMoney(expiringSoonRevenue, currency === null ? null : singleCurrency(expiringSoonByCurrency))} at risk
            </p>
          )}
        </button>
        <button type="button" data-testid="stat-expired" onClick={() => showMembers('expired')}
          className="text-left bg-gray-900 border border-red-900/50 hover:border-red-700 rounded-2xl p-4 transition">
          <p className="text-xs text-gray-500 uppercase tracking-wider mb-1">Expired</p>
          <p className="text-3xl font-bold text-red-400">{statusCounts.expired}</p>
          {expiredClients.length > 0 ? (
            <p className="text-xs text-red-300/80 mt-1" data-testid="expired-names">
              {expiredClients.slice(0, 3).map(c => c.full_name.split(' ')[0]).join(', ')}
              {expiredClients.length > 3 ? ` +${expiredClients.length - 3} more` : ''} · follow up
            </p>
          ) : (
            <p className="text-xs text-gray-600 mt-1">Not renewed</p>
          )}
        </button>
        </>}
        {canFees && thisMonthCard}
      </div>

      {/* Balances still to pay (Payments v1, #139); the dojo home lists them in Fees to collect */}
      {canFees && (() => {
        const rows = balanceRows(clients, paidMap, holdIds)
        return rows.length === 0 ? null : (
          <div className="px-4 sm:px-8 pt-3">
            <div data-testid="balances-card" className="bg-gray-900 border border-amber-900/50 rounded-2xl p-4">
              <p className="text-xs text-gray-500 uppercase tracking-wider">Balances due · {rows.length}</p>
              <BalanceList rows={rows} country={country} currency={currency} onOpen={id => openClient(id)}
                onCollect={can('members') ? row => setPaidTarget({ person: row.student, balance: row.balance }) : undefined} />
            </div>
          </div>
        )
      })()}

      {/* Revenue drill-in, with the plan breakdown under it (was its own card further down) */}
      {showRevenueDrillIn && canFees && <>{revenueDrillIn}{planBreakdown}</>}

      {/* Leads (#52): follow-ups due, new this week, this month's joined / lost (not for a manager without enquiries) */}
      {can('leads') && <div className="px-4 sm:px-8 pt-3">
        {!leadStats ? (
          <div className="h-12 rounded-2xl bg-gray-900 border border-gray-800 animate-pulse" aria-label="Loading" />
        ) : leadStats.rows === 0 ? (
          <button type="button" data-nav onClick={() => router.push('/company/leads')}
            className="w-full text-left bg-gray-900 border border-gray-800 rounded-2xl px-5 py-3 text-sm text-gray-400 hover:border-gray-600 transition">
            Track enquiries <span className="text-white font-medium">→ Leads</span>
          </button>
        ) : (() => {
          const s = leadStats.summary
          const due = s.dueToday + s.overdue
          return (
            <button type="button" data-nav onClick={() => router.push('/company/leads')}
              className={`w-full text-left bg-gray-900 border rounded-2xl p-4 hover:border-gray-600 transition ${s.overdue ? 'border-red-900/50' : 'border-gray-800'}`}>
              <div className="flex items-baseline justify-between gap-3">
                <p className="text-xs text-gray-500 uppercase tracking-wider">Leads</p>
                <span className="text-gray-500 text-sm">→</span>
              </div>
              <div className="mt-1.5 flex flex-wrap gap-x-5 gap-y-1 text-sm text-gray-400">
                <p><span className={`text-lg font-bold ${s.overdue ? 'text-red-400' : due ? 'text-amber-400' : 'text-white'}`}>{due}</span> follow-up{due === 1 ? '' : 's'} due</p>
                <p><span className="text-lg font-bold text-white">{s.newThisWeek}</span> new this week</p>
              </div>
              <p className="text-xs text-gray-500 mt-1">
                This month: <span className="text-green-400 font-semibold">{s.joinedThisMonth}</span> joined · <span className="text-gray-300 font-semibold">{s.lostThisMonth}</span> lost
                {s.conversionPct !== null ? ` · ${s.conversionPct}%` : ''}
              </p>
            </button>
          )
        })()}
      </div>}

      {/* Training today (8 Dec): one card for PT training instead of the separate Coach assignments, Today's schedule link,
          Training and Coach activity cards. Closed = one summary line (+ Schedule →); open = tabs Today · This week ·
          Coaches · Needs attention, each the same list as before. Coaches / Needs attention only for gyms with coach logins */}
      {trainModule && ptCount > 0 && !attendanceMode && (() => {
        const hasCoaches = !coachCompany && coaches.length > 0
        const attention = hasCoaches ? new Set([...idleClients, ...noPrimaryClients, ...membershipAttention.map(x => x.c)].map(c => c.id)).size : 0
        const views: [TrainingView, string][] = [
          ['today', 'Today'], ['week', 'This week'],
          ...(hasCoaches ? [['coaches', sw.many], ['attention', attention ? `Needs attention (${attention})` : 'Needs attention']] as [TrainingView, string][] : []),
        ]
        const view: TrainingView = views.some(([k]) => k === trainingView) ? trainingView : 'today'
        const forCoach = activityCoach ? coaches.find(c => c.id === activityCoach) : null
        return (
        <div className="px-4 sm:px-8 pt-3">
          <div data-testid="training-card" className="bg-gray-900 border border-purple-900/50 rounded-2xl p-4">
            <div className="flex items-start justify-between gap-3">
              <button type="button" onClick={() => setShowTraining(!showTraining)} aria-expanded={showTraining}
                className="flex-1 min-w-0 flex items-start justify-between gap-3 text-left">
                <span className="min-w-0">
                  <span className="block text-xs text-gray-500 uppercase tracking-wider">Training today <span className="normal-case text-gray-600">({ptWord(businessType)}) · {formatDate(new Date(), country, 'weekday')}</span></span>
                  {recent ? (
                    <span className="block text-xs text-gray-500 mt-1" data-testid="training-summary">
                      <span className={`font-semibold ${trainedToday.length ? 'text-green-400' : 'text-gray-400'}`}>{trainedToday.length}</span> trained
                      {dueToday.length > 0 && <> · <span className="font-semibold text-white">{dueToday.length}</span> still due</>}
                      {weekTotals.planned > 0 && <> · <span className={`font-semibold ${pctColor(pct(weekTotals))}`}>{pct(weekTotals)}%</span> this week</>}
                      {attention > 0 && <> · <span className="font-semibold text-amber-400">{attention}</span> need attention</>}
                    </span>
                  ) : (
                    <span className="block mt-1.5 h-3 w-40 rounded bg-gray-800 animate-pulse" aria-label="Loading" />
                  )}
                </span>
                <span className={`text-gray-500 text-sm transition-transform inline-block ${showTraining ? 'rotate-180' : ''}`} aria-hidden="true">▾</span>
              </button>
              {/* Today's schedule (read-only, PT sessions by workout time): was its own card. Not for dojos (attendance instead) */}
              {!dojo && (
                <button type="button" data-nav onClick={() => router.push('/company/today')} data-testid="training-schedule"
                  className="text-xs text-orange-400 hover:text-orange-300 shrink-0 pt-0.5">
                  {coachCompany ? 'My day' : 'Schedule'} →
                </button>
              )}
            </div>
            {showTraining && (
              <>
                <div className="mt-3 flex gap-1 flex-wrap" role="tablist" aria-label="Training">
                  {views.map(([k, label]) => (
                    <button key={k} type="button" role="tab" aria-selected={view === k} data-testid={`training-tab-${k}`}
                      onClick={() => setTrainingView(k)}
                      className={`text-xs px-2.5 py-1.5 rounded-lg transition font-medium ${view === k ? 'bg-white text-gray-900' : 'text-gray-400 hover:bg-gray-800 hover:text-white'} ${k === 'attention' && attention > 0 && view !== k ? 'text-amber-400' : ''}`}>
                      {label}
                    </button>
                  ))}
                </div>
                {!training || !recent ? (
                  <div className="mt-3 h-10 rounded-lg bg-gray-800 animate-pulse" aria-label="Loading" />
                ) : view === 'today' ? (
                  <>
                {/* TODAY */}
                <div className="mt-3">
                  <div className="flex items-baseline justify-between gap-3">
                    <p className="text-[11px] text-gray-500 uppercase tracking-wider">Today</p>
                    <p className="text-xs text-gray-500"><span className={`font-semibold ${trainedToday.length ? 'text-green-400' : 'text-gray-400'}`}>{trainedToday.length}</span> trained</p>
                  </div>
                  {trainedToday.length === 0 ? (
                    <p className="text-sm text-gray-400 mt-1">No {dojo ? 'student' : 'PT'} sessions logged yet today.</p>
                  ) : (
                    <ul className="mt-1 divide-y divide-gray-800">
                      {trainedToday.map(s => {
                        const c = ptById[s.client_id]
                        const ex = s.exercises_done as ExercisesDone | null | undefined
                        const what = s.plan_day ? s.plan_day : s.activity ? activityText(s.activity) : 'Session'
                        return (
                          <li key={s.id}>
                            <button type="button" data-nav onClick={() => openClient(c.id, '?tab=sessions')}
                              className="w-full text-left py-2 flex items-baseline justify-between gap-3">
                              <span className="min-w-0">
                                <span className="block text-sm text-white truncate">✓ {c.full_name}</span>
                                <span className="block text-[11px] text-gray-500 truncate">
                                  {what}
                                  {ex && Array.isArray(ex.done) && ex.total ? ` · ${ex.done.length} of ${ex.total} exercises` : ''}
                                  {s.duration_minutes ? ` · ${s.duration_minutes} min` : ''}
                                </span>
                              </span>
                              {!coachCompany && <span className="text-[11px] text-gray-400 shrink-0">{loggedByText(s)}</span>}
                            </button>
                          </li>
                        )
                      })}
                    </ul>
                  )}
                  {dueToday.length > 0 && (
                    <div className="mt-2">
                      <p className="text-[11px] text-gray-500 mb-1.5">Workout today, not done yet</p>
                      <div className="flex flex-wrap gap-2">
                        {dueToday.map(({ c, label }) => (
                          <button key={c.id} type="button" data-nav onClick={() => openClient(c.id, dojo ? '?tab=sessions&log=today' : '?tab=plans&day=today')}
                            title={label}
                            className="text-xs px-2.5 py-1.5 rounded-lg border border-green-800 bg-gray-800 text-gray-200 hover:border-green-500">
                            {c.full_name.split(' ')[0]} <span className="text-green-300">Mark today</span>
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
                  </>
                ) : view === 'week' ? (
                  <>
                {/* THIS WEEK — each client's plan week (7 days from its start) */}
                <div className="mt-3">
                  <p className="text-[11px] text-gray-500 uppercase tracking-wider">This week <span className="normal-case text-gray-600">{dojo ? '(since Monday)' : <>(each client&apos;s plan week)</>}</span></p>
                  {/* Dojo: no plans (attendance replaces them later), so no plan progress, missed days or "no plan" list */}
                  {!dojo && <>
                  {weekTotals.planned === 0 ? (
                    <p className="text-sm text-gray-400 mt-1">No {dojo ? 'student' : 'PT client'} has a plan for this week yet.</p>
                  ) : (
                    <>
                      <div className="flex items-baseline gap-2 mt-1">
                        <p className={`text-3xl font-bold ${pctColor(pct(weekTotals))}`}>{pct(weekTotals)}%</p>
                        <p className="text-sm text-gray-400">{weekTotals.done} of {weekTotals.planned} workout days done so far</p>
                      </div>
                      <div className="mt-2 h-2 rounded-full bg-gray-800 overflow-hidden" role="progressbar" aria-valuenow={pct(weekTotals) ?? 0} aria-valuemin={0} aria-valuemax={100}>
                        <div className="h-full bg-purple-500 rounded-full" style={{ width: `${pct(weekTotals)}%` }} />
                      </div>
                      <p className="text-xs text-gray-500 mt-2">{withPlanCount} of {ptCount} {ptWord(businessType)} have a plan this week</p>
                    </>
                  )}
                  {missedWeek.length > 0 && (
                    <div className="mt-3">
                      <p className="text-[11px] text-gray-500 mb-1.5">Missed (workout days already passed, not done)</p>
                      <div className="flex flex-wrap gap-2">
                        {missedWeek.slice(0, 10).map(({ c, days }) => (
                          <button key={c.id} type="button" data-nav onClick={() => openClient(c.id, '?tab=plans')}
                            className="text-xs px-2.5 py-1.5 rounded-lg border border-red-900 bg-red-950/30 text-red-200 hover:border-red-600">
                            {c.full_name.split(' ')[0]} <span className="text-red-300">{days.join(', ')}</span>
                          </button>
                        ))}
                        {missedWeek.length > 10 && <span className="text-xs text-gray-500 self-center">+{missedWeek.length - 10} more</span>}
                      </div>
                    </div>
                  )}
                  {noPlanClients.length > 0 && (
                    <div className="mt-3">
                      <p className="text-[11px] text-gray-500 mb-1.5">No plan this week</p>
                      <div className="flex flex-wrap gap-2">
                        {noPlanClients.slice(0, 8).map(c => (
                          <button key={c.id} type="button" data-nav onClick={() => openClient(c.id)}
                            className="text-xs px-2.5 py-1.5 rounded-lg border border-amber-900 bg-amber-950/40 text-amber-200 hover:border-amber-600">
                            {c.full_name.split(' ')[0]}
                          </button>
                        ))}
                        {noPlanClients.length > 8 && <span className="text-xs text-gray-500 self-center">+{noPlanClients.length - 8} more</span>}
                      </div>
                    </div>
                  )}
                  </>}
                  {dojo && byLogger.length === 0 && <p className="text-sm text-gray-400 mt-1">No sessions logged yet this week.</p>}
                  {!coachCompany && byLogger.length > 0 && (
                    <div className="mt-3">
                      <p className="text-[11px] text-gray-500 mb-1.5">Logged by · today / since Mon</p>
                      <ul className="space-y-1">
                        {byLogger.map(([id, n]) => (
                          <li key={id} className="flex items-baseline justify-between gap-3 text-sm">
                            <span className="text-gray-200 truncate">{loggerName(id)}</span>
                            <span className="text-gray-400 shrink-0"><span className="text-white font-semibold">{n.today}</span> / {n.week}</span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                </div>
                    {fourWeeks && (
                      <p className="text-xs text-gray-500 mt-3">Last 4 weeks <span className={`font-semibold ${pctColor(pct(fourWeeks))}`}>{pct(fourWeeks)}%</span></p>
                    )}
                  </>
                ) : view === 'coaches' ? (
                  <>
                    {/* Coach activity (#40): who trained whom, covering. Tap a coach to filter (also filters Needs attention) */}
                    <div className="mt-3 flex items-baseline justify-between gap-3">
                      <p className="text-[11px] text-gray-500 uppercase tracking-wider">Activity <span className="normal-case text-gray-600">· sessions / {dojo ? 'students' : 'clients'} today / since Mon</span></p>
                      {activityCoach && (
                        <button type="button" onClick={() => setActivityCoach(null)} className="text-xs text-orange-400 hover:text-orange-300 shrink-0">
                          All {sw.many.toLowerCase()}
                        </button>
                      )}
                    </div>
                <ul className="mt-2 divide-y divide-gray-800">
                  {coachActivity.filter(a => !activityCoach || a.coach.id === activityCoach).map(a => {
                    const open = activityCoach === a.coach.id
                    const first = a.coach.full_name.trim().split(/\s+/)[0]
                    return (
                      <li key={a.coach.id} className="py-2">
                        <button type="button" onClick={() => setActivityCoach(open ? null : a.coach.id)} aria-expanded={open}
                          className="w-full text-left flex items-baseline justify-between gap-3">
                          <span className={`text-sm truncate ${a.coach.archived_at ? 'text-gray-500' : 'text-white'}`}>{a.coach.full_name}{a.coach.archived_at ? ' (off)' : ''}</span>
                          <span className="text-xs text-gray-400 shrink-0">
                            <span className="text-white font-semibold">{a.today.sessions}</span> / {a.week.sessions} sessions
                            {' · '}{a.today.clients.length} / {a.week.clients.length} {dojo ? 'students' : 'clients'}
                            {a.week.covering > 0 && <span className="text-sky-300"> · {a.today.covering} / {a.week.covering} covering</span>}
                          </span>
                        </button>
                        {a.byOthers.length > 0 && (
                          <p className="text-[11px] text-gray-500 mt-0.5">{first}&apos;s clients: {a.byOthers.length} trained by others</p>
                        )}
                        {open && (
                          <div className="mt-2 space-y-1.5">
                            {([['Today', a.today.clients], ['Since Mon', a.week.clients], [`${first}'s clients trained by others`, a.byOthers]] as const).map(([label, list]) => (
                              list.length > 0 && (
                                <div key={label}>
                                  <p className="text-[11px] text-gray-500 mb-1">{label}</p>
                                  <div className="flex flex-wrap gap-1.5">
                                    {list.map(c => (
                                      <button key={c.id} type="button" data-nav onClick={() => openClient(c.id, '?tab=sessions')}
                                        className="text-xs px-2.5 py-1 rounded-lg border border-gray-700 bg-gray-800 text-gray-200 hover:border-gray-500">
                                        {c.full_name.split(' ')[0]}
                                      </button>
                                    ))}
                                  </div>
                                </div>
                              )
                            ))}
                            {a.week.sessions === 0 && <p className="text-xs text-gray-500">No sessions logged since Mon.</p>}
                          </div>
                        )}
                      </li>
                    )
                  })}
                </ul>
                    {/* Coach assignments (#40): how many PT clients each coach is primary coach for, and who has none */}
                    <div className="mt-3 border-t border-gray-800 pt-3">
                      <div className="flex items-baseline justify-between gap-3">
                        <p className="text-[11px] text-gray-500 uppercase tracking-wider">Primary {sw.one.toLowerCase()} <span className="normal-case text-gray-600">({ptWord(businessType)} each)</span></p>
                        <p className="text-xs text-gray-500 shrink-0">{ptCount - unassigned.length} of {ptCount} assigned</p>
                      </div>
            <ul className="mt-2 divide-y divide-gray-800">
              {[...assignments.map(a => ({ id: a.coach.id, name: a.coach.full_name, off: !!a.coach.archived_at, clients: a.clients })),
                ...(unassigned.length ? [{ id: 'none', name: `No primary ${sw.one.toLowerCase()}`, off: false, clients: unassigned }] : [])].map(row => {
                const open = assignCoach === row.id
                const trainedToday = row.clients.filter(c => trainedTodayIds.has(c.id)).length
                return (
                  <li key={row.id} className="py-2">
                    <button type="button" onClick={() => setAssignCoach(open ? null : row.id)} aria-expanded={open} disabled={!row.clients.length}
                      className="w-full text-left">
                      <div className="flex items-baseline justify-between gap-3">
                        <span className={`text-sm truncate ${row.id === 'none' ? 'text-amber-300' : row.off ? 'text-gray-500' : 'text-white'}`}>
                          {row.name}{row.off ? ' (login off)' : ''}
                        </span>
                        <span className="text-xs text-gray-400 shrink-0">
                          <span className="text-lg font-bold text-white">{row.clients.length}</span> {dojo ? (row.clients.length === 1 ? 'student' : 'students') : `client${row.clients.length === 1 ? '' : 's'}`}
                          {row.clients.length > 0 && !attendanceMode && <span className="text-gray-500"> · {trainedToday} trained today</span>}
                        </span>
                      </div>
                      <div className="mt-1.5 h-1.5 rounded-full bg-gray-800 overflow-hidden">
                        <div className={`h-full rounded-full ${row.id === 'none' ? 'bg-amber-500' : row.off ? 'bg-gray-600' : 'bg-purple-500'}`}
                          style={{ width: `${Math.round((row.clients.length / maxAssigned) * 100)}%` }} />
                      </div>
                    </button>
                    {open && (
                      <div className="mt-2 flex flex-wrap gap-1.5">
                        {row.clients.map(c => (
                          <button key={c.id} type="button" data-nav onClick={() => openClient(c.id)}
                            className="text-xs px-2.5 py-1 rounded-lg border border-gray-700 bg-gray-800 text-gray-200 hover:border-gray-500">
                            {trainedTodayIds.has(c.id) ? '✓ ' : ''}{c.full_name}
                          </button>
                        ))}
                      </div>
                    )}
                  </li>
                )
              })}
            </ul>
            <p className="text-[11px] text-gray-600 mt-2">Set the primary {sw.one.toLowerCase()} on Add {mw.one} or the {mw.one.toLowerCase()}&apos;s Profile tab. Any {sw.one.toLowerCase()} can still train any {mw.one.toLowerCase()}.</p>
                    </div>
                  </>
                ) : (
                  <>
                    {forCoach && (
                      <p className="mt-3 text-xs text-gray-500">
                        {forCoach.full_name}&apos;s {dojo ? 'students' : 'clients'} ·{' '}
                        <button type="button" onClick={() => setActivityCoach(null)} className="text-orange-400 hover:text-orange-300">All {sw.many.toLowerCase()}</button>
                      </p>
                    )}
                {(idleClients.length > 0 || noPrimaryClients.length > 0 || membershipAttention.length > 0) && (
                  <div className="mt-3 space-y-2.5">
                    {idleClients.length > 0 && (
                      <div>
                        <p className="text-[11px] text-gray-500 mb-1.5">No session in 7+ days</p>
                        <div className="flex flex-wrap gap-1.5">
                          {idleClients.slice(0, 12).map(c => (
                            <button key={c.id} type="button" data-nav onClick={() => openClient(c.id)}
                              className="text-xs px-2.5 py-1 rounded-lg border border-amber-900 bg-amber-950/40 text-amber-200 hover:border-amber-600">
                              {c.full_name.split(' ')[0]}
                            </button>
                          ))}
                          {idleClients.length > 12 && <span className="text-xs text-gray-500 self-center">+{idleClients.length - 12} more</span>}
                        </div>
                      </div>
                    )}
                    {noPrimaryClients.length > 0 && (
                      <div>
                        <p className="text-[11px] text-gray-500 mb-1.5">No primary {sw.one.toLowerCase()} set</p>
                        <div className="flex flex-wrap gap-1.5">
                          {noPrimaryClients.slice(0, 12).map(c => (
                            <button key={c.id} type="button" data-nav onClick={() => openClient(c.id)}
                              className="text-xs px-2.5 py-1 rounded-lg border border-gray-700 bg-gray-800 text-gray-200 hover:border-gray-500">
                              {c.full_name.split(' ')[0]}
                            </button>
                          ))}
                          {noPrimaryClients.length > 12 && <span className="text-xs text-gray-500 self-center">+{noPrimaryClients.length - 12} more</span>}
                        </div>
                      </div>
                    )}
                    {membershipAttention.length > 0 && (
                      <div>
                        <p className="text-[11px] text-gray-500 mb-1.5">Membership ending soon or expired</p>
                        <div className="flex flex-wrap gap-1.5">
                          {membershipAttention.slice(0, 12).map(({ c, m, left }) => (
                            <button key={c.id} type="button" data-nav onClick={() => openClient(c.id)}
                              className={`text-xs px-2.5 py-1 rounded-lg border hover:border-gray-500 ${left < 0 ? 'border-red-900 bg-red-950/30 text-red-200' : 'border-amber-900 bg-amber-950/40 text-amber-200'}`}>
                              {c.full_name.split(' ')[0]} <span className="opacity-80">{left < 0 ? 'expired' : `ends ${fmtDate(m.end_date, country)}`}</span>
                            </button>
                          ))}
                          {membershipAttention.length > 12 && <span className="text-xs text-gray-500 self-center">+{membershipAttention.length - 12} more</span>}
                        </div>
                      </div>
                    )}
                  </div>
                )}
                    {attention === 0 && <p className="mt-3 text-sm text-gray-400">Nothing needs attention right now.</p>}
                  </>
                )}
              </>
            )}
          </div>
        </div>
        )
      })()}

      {/* Attendance (dojos, #78): today's batches across branches, each opens its roll call; month view link */}
      {attendanceMode && (
        <div className="px-4 sm:px-8 pt-3">
          <div className="bg-gray-900 border border-gray-800 rounded-2xl p-4">
            <div className="flex items-baseline justify-between gap-3 mb-2">
              <p className="text-xs text-gray-500 uppercase tracking-wider">Attendance <span className="normal-case text-gray-600">· {formatDate(new Date(), country, 'weekday')}</span></p>
              <span className="flex gap-3">
                <button type="button" data-nav onClick={() => router.push('/company/attendance/today')} className="text-xs text-orange-400 hover:text-orange-300">All of today →</button>
                <button type="button" data-nav onClick={() => router.push('/company/attendance')} className="text-xs text-orange-400 hover:text-orange-300">This month →</button>
              </span>
            </div>
            {todaysBatches.length === 0 ? <p className="text-sm text-gray-500">No batches today.</p> : (
              <div className="flex flex-wrap gap-2">
                {todaysBatches.map(b => {
                  const came = (attToday || []).filter(a => a.batch_id === b.id).length
                  return (
                    <button key={b.id} type="button" data-nav onClick={() => router.push(`/company/attendance/${b.id}`)}
                      className={`text-xs px-3 py-2 rounded-lg border bg-gray-800 hover:border-orange-600 ${came ? 'border-green-800 text-gray-100' : 'border-gray-700 text-gray-300'}`}>
                      {branchList.filter(x => !x.is_archived).length > 1 ? `${branchById[b.branch_id]?.name} · ` : ''}{b.name}
                      <span className="text-gray-500"> {batchWhen(b, country).split(' · ')[1] || ''}</span>
                      <span className={came ? 'text-green-400 font-semibold' : 'text-orange-400'}> · {came ? `${came} came` : 'take attendance'}</span>
                    </button>
                  )
                })}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Branches & batches (dojos, #77): owner / partner manage them on their own page */}
      {dojo && batchesOn && (
        <div className="px-4 sm:px-8 pt-3">
          <button type="button" data-nav onClick={() => router.push('/company/batches')}
            className="w-full text-left bg-gray-900 border border-gray-800 rounded-2xl px-5 py-3 text-sm text-gray-400 hover:border-gray-600 transition">
            {branchList.some(b => !b.is_archived)
              ? <>{branchList.filter(b => !b.is_archived).length} branch{branchList.filter(b => !b.is_archived).length === 1 ? '' : 'es'} · {batchList.filter(b => !b.is_archived).length} batch{batchList.filter(b => !b.is_archived).length === 1 ? '' : 'es'} <span className="text-white font-medium">→ Branches &amp; batches</span></>
              : <>No branches yet <span className="text-white font-medium">→ Branches &amp; batches</span></>}
          </button>
        </div>
      )}

      {/* Belt grading (grading on + the gym has belts): exams, picking students, results */}
      {beltsOn && (
        <div className="px-4 sm:px-8 pt-3">
          <button type="button" data-nav onClick={() => router.push('/company/grading')} data-testid="grading-link"
            className="w-full text-left bg-gray-900 border border-gray-800 rounded-2xl px-5 py-3 text-sm text-gray-400 hover:border-gray-600 transition">
            Schedule exams, pick {mw.many.toLowerCase()} <span className="text-white font-medium">→ Belt grading</span>
          </button>
        </div>
      )}

      {/* Exercise list, Coaches (#40), Managers (#125), CoachBoard plan and Settings: in the ⋯ menu and the Manage
          area under the list (8 Dec). Plan breakdown: under the revenue drill-in (or in Manage without money) */}

      {membersTable}

      {gymManage}
      {gymMenu}
      </>)}
      {/* Add Member Modal */}
      {showForm && (
        <div data-testid="add-member-form" className="fixed inset-0 z-50 bg-gray-950/95 overflow-y-auto">
          <div className="px-4 py-6 max-w-lg mx-auto">
            <div className="bg-gray-900 border border-gray-800 rounded-2xl p-6">
              <div className="flex justify-between items-center mb-4">
                <h3 className="font-semibold text-white">New {mw.one}</h3>
                <button onClick={closeAddForm}
                  className="text-gray-500 hover:text-white transition text-xl leading-none">✕</button>
              </div>
              {fromLead && (
                <p className="mb-3 text-xs text-green-300 bg-green-950/40 border border-green-900 rounded-lg px-3 py-2">
                  From enquiry: {fromLead.name}{fromLead.source ? ` · ${sourceLabel(fromLead.source)}` : ''}
                </p>
              )}
              {fromForm && (
                <div data-testid="from-form" className="mb-3 text-xs text-green-300 bg-green-950/40 border border-green-900 rounded-lg px-3 py-2 space-y-1">
                  <p className="font-medium">From the parent&apos;s form. Check it, then tap Create.</p>
                  <p>Parent says: {fromForm.says}</p>
                  {fromForm.beltUnknown && <p className="text-amber-300">The parent didn&apos;t give the belt: pick it below.</p>}
                  {fromForm.batchUnknown && <p className="text-amber-300">The parent didn&apos;t pick a batch: {fromForm.usedLast.includes('batch') ? 'the last one you used is filled in.' : 'pick one below.'}</p>}
                  {fromForm.usedLast.includes('amount') && <p className="text-amber-300">Plan and amount are from the last student you added. Tap Paid if the money has come in.</p>}
                </div>
              )}
              <div className="grid grid-cols-2 gap-3">
                <input type="text" placeholder="Full name"
                  value={newClient.full_name}
                  onChange={e => setNewClient({ ...newClient, full_name: e.target.value })}
                  className="col-span-2 bg-gray-800 text-white rounded-lg px-4 py-2.5 outline-none focus:ring-2 focus:ring-white border border-gray-700 text-sm placeholder-gray-600" />
                {multiCountry && (
                  // Multi-country gyms: the member's own country (sets the phone code, currency and how they log in)
                  <div className="col-span-2">
                    <label className="text-xs text-gray-500 mb-1 block">Country</label>
                    <select value={newClientPlace().country}
                      onChange={e => setNewClient({ ...newClient, country: normalizeCountry(e.target.value), phone_country: '', currency: '' })}
                      className="w-full bg-gray-800 text-white rounded-lg px-4 py-2.5 outline-none focus:ring-2 focus:ring-white border border-gray-700 text-sm">
                      {COUNTRIES.map(c => <option key={c.code} value={c.code}>{c.label}</option>)}
                    </select>
                  </div>
                )}
                {newClientChild() && (
                  <label className="col-span-2 -mb-2 text-xs text-gray-500">Student&apos;s phone (optional — only if they will log in)</label>
                )}
                {multiCountry ? (
                  <div className="col-span-2 flex gap-2">
                    <CountryCodePicker value={newClientPlace().phoneCountry}
                      onChange={c => setNewClient({ ...newClient, phone_country: c })} className="py-2.5" />
                    <input type="tel" placeholder={`${phonePlaceholder(newClientPlace().phoneCountry)} (optional)`}
                      value={newClient.phone}
                      onChange={e => setNewClient({ ...newClient, phone: e.target.value })}
                      className="w-full min-w-0 bg-gray-800 text-white rounded-lg px-4 py-2.5 outline-none focus:ring-2 focus:ring-white border border-gray-700 text-sm placeholder-gray-600" />
                  </div>
                ) : (
                  <input type="tel" placeholder={`${phonePlaceholder(country ?? 'IN')} (optional)`}
                    value={newClient.phone}
                    onChange={e => setNewClient({ ...newClient, phone: e.target.value })}
                    className={`${loginMethod(newClientPlace().country) === 'phone' ? 'col-span-2 ' : ''}bg-gray-800 text-white rounded-lg px-4 py-2.5 outline-none focus:ring-2 focus:ring-white border border-gray-700 text-sm placeholder-gray-600`} />
                )}
                {/* Email: outside India only, and only as a login when no username is given (India: username or no login) */}
                {loginMethod(newClientPlace().country) !== 'phone' && studentLoginsOffered(businessType) ? (
                  <input type="email" placeholder="Email (optional)"
                    value={newClient.email}
                    onChange={e => setNewClient({ ...newClient, email: e.target.value })}
                    className={`${multiCountry ? 'col-span-2 ' : ''}bg-gray-800 text-white rounded-lg px-4 py-2.5 outline-none focus:ring-2 focus:ring-white border border-gray-700 text-sm placeholder-gray-600`} />
                ) : null}
                {guardianColumns && (
                  // Parent / guardian (any business type; ticked by default only for a dojo). The parent's phone is
                  // contact only, never a login, so siblings can share it.
                  <label className="col-span-2 flex items-center gap-2 cursor-pointer">
                    <input type="checkbox" checked={newClientChild()}
                      onChange={e => {
                        const on = e.target.checked
                        // From an enquiry: carry the phone across to the field that is now in use
                        const move = fromLead && (on ? !newClient.guardian_phone : !newClient.phone)
                        setNewClient({
                          ...newClient, child: on,
                          ...(move && on ? { guardian_phone: newClient.phone, phone: '' } : {}),
                          ...(move && !on ? { phone: newClient.guardian_phone, guardian_phone: '' } : {}),
                        })
                      }}
                      className="w-4 h-4 accent-orange-500" />
                    <span className="text-sm text-gray-300">Child — add parent details</span>
                  </label>
                )}
                {newClientChild() && (
                  <div className="col-span-2 grid grid-cols-2 gap-3 border border-gray-800 rounded-lg p-3">
                    <input type="text" placeholder="Parent name"
                      value={newClient.guardian_name}
                      onChange={e => setNewClient({ ...newClient, guardian_name: e.target.value })}
                      className="bg-gray-800 text-white rounded-lg px-4 py-2.5 outline-none focus:ring-2 focus:ring-white border border-gray-700 text-sm placeholder-gray-600" />
                    <select value={newClient.guardian_relation} aria-label="Relation"
                      onChange={e => setNewClient({ ...newClient, guardian_relation: e.target.value })}
                      className="bg-gray-800 text-white rounded-lg px-4 py-2.5 outline-none focus:ring-2 focus:ring-white border border-gray-700 text-sm">
                      {GUARDIAN_RELATIONS.map(r => <option key={r}>{r}</option>)}
                    </select>
                    <div className="col-span-2 flex gap-2">
                      {multiCountry && (
                        <CountryCodePicker value={newClientParentCountry()}
                          onChange={c => setNewClient({ ...newClient, guardian_phone_country: c })} className="py-2.5" />
                      )}
                      <input type="tel" placeholder={`Parent phone (${phoneHint(newClientParentCountry())})`} aria-label="Parent phone"
                        value={newClient.guardian_phone}
                        onChange={e => setNewClient({ ...newClient, guardian_phone: e.target.value })}
                        className="w-full min-w-0 bg-gray-800 text-white rounded-lg px-4 py-2.5 outline-none focus:ring-2 focus:ring-white border border-gray-700 text-sm placeholder-gray-600" />
                    </div>
                    <p className="col-span-2 -mt-1 text-xs text-gray-500">Fee reminders go to the parent on WhatsApp.</p>
                  </div>
                )}
                {dojo && (
                  // Dojo: the whole student profile on one screen (Age, Gender, Medical); editable later on the Profile tab
                  <>
                    {datesColumns ? (
                      // Date of birth (required for dojos); the age is worked out from it, never typed (lib/member-dates.ts)
                      <div>
                        <label className="text-xs text-gray-500 mb-1 block">
                          Date of birth{newClient.date_of_birth && ageOf({ date_of_birth: newClient.date_of_birth }, localDateIso()) !== null
                            ? <span className="text-gray-300"> · {ageText(ageOf({ date_of_birth: newClient.date_of_birth }, localDateIso()))}</span> : null}
                        </label>
                        <input type="date" aria-label="Date of birth" data-testid="add-dob" max={localDateIso()}
                          value={newClient.date_of_birth}
                          onChange={e => setNewClient({ ...newClient, date_of_birth: e.target.value })}
                          className="w-full bg-gray-800 text-white rounded-lg px-4 py-2.5 outline-none focus:ring-2 focus:ring-white border border-gray-700 text-sm" />
                      </div>
                    ) : (
                      <input type="number" placeholder="Age" min={1} max={120} aria-label="Age"
                        value={newClient.age}
                        onChange={e => setNewClient({ ...newClient, age: e.target.value })}
                        className="bg-gray-800 text-white rounded-lg px-4 py-2.5 outline-none focus:ring-2 focus:ring-white border border-gray-700 text-sm placeholder-gray-600" />
                    )}
                    <select value={newClient.gender} aria-label="Gender"
                      onChange={e => setNewClient({ ...newClient, gender: e.target.value })}
                      className={`${datesColumns ? 'self-end ' : ''}bg-gray-800 text-white rounded-lg px-4 py-2.5 outline-none focus:ring-2 focus:ring-white border border-gray-700 text-sm`}>
                      <option value="">Gender</option>
                      <option>Male</option>
                      <option>Female</option>
                      <option>Other</option>
                    </select>
                    <textarea placeholder="Medical conditions / injuries (optional)"
                      value={newClient.medical_conditions}
                      onChange={e => setNewClient({ ...newClient, medical_conditions: e.target.value })}
                      rows={2}
                      className="col-span-2 bg-gray-800 text-white rounded-lg px-4 py-2.5 outline-none focus:ring-2 focus:ring-white border border-gray-700 text-sm resize-none placeholder-gray-600" />
                    {/* Branch + home batch (once branches exist). Picking a batch sets its branch; the student can attend any batch */}
                    {batchesOn && branchList.some(b => !b.is_archived) && (
                      <>
                        <select value={newClient.branch_id} aria-label="Branch"
                          onChange={e => setNewClient({ ...newClient, branch_id: e.target.value, batch_id: '' })}
                          className="bg-gray-800 text-white rounded-lg px-4 py-2.5 outline-none focus:ring-2 focus:ring-white border border-gray-700 text-sm">
                          <option value="">Branch</option>
                          {branchList.filter(b => !b.is_archived).map(b => <option key={b.id} value={b.id}>{b.name}</option>)}
                        </select>
                        <select value={newClient.batch_id} aria-label="Home batch"
                          onChange={e => {
                            const batch = batchList.find(b => b.id === e.target.value)
                            setNewClient({ ...newClient, batch_id: e.target.value, ...(batch ? { branch_id: batch.branch_id } : {}) })
                          }}
                          className="bg-gray-800 text-white rounded-lg px-4 py-2.5 outline-none focus:ring-2 focus:ring-white border border-gray-700 text-sm">
                          <option value="">Home batch</option>
                          {sortBatches(batchList.filter(b => !b.is_archived && (!newClient.branch_id || b.branch_id === newClient.branch_id)
                            && !branchById[b.branch_id]?.is_archived)).map(b => (
                            <option key={b.id} value={b.id}>
                              {newClient.branch_id ? '' : `${branchById[b.branch_id]?.name || ''} · `}{b.name}{batchWhen(b, country) ? ` (${batchWhen(b, country)})` : ''}
                            </option>
                          ))}
                        </select>
                      </>
                    )}
                  </>
                )}
                {!dojo && datesColumns && (
                  // Gyms / coaches: optional date of birth; when filled the age is worked out and the Age box hides
                  <>
                    <div>
                      <label className="text-xs text-gray-500 mb-1 block">
                        Date of birth (optional){newClient.date_of_birth && ageOf({ date_of_birth: newClient.date_of_birth }, localDateIso()) !== null
                          ? <span className="text-gray-300"> · {ageText(ageOf({ date_of_birth: newClient.date_of_birth }, localDateIso()))}</span> : null}
                      </label>
                      <input type="date" aria-label="Date of birth" data-testid="add-dob" max={localDateIso()}
                        value={newClient.date_of_birth}
                        onChange={e => setNewClient({ ...newClient, date_of_birth: e.target.value })}
                        className="w-full bg-gray-800 text-white rounded-lg px-4 py-2.5 outline-none focus:ring-2 focus:ring-white border border-gray-700 text-sm" />
                    </div>
                    {!newClient.date_of_birth ? (
                      <input type="number" placeholder="Age (optional)" min={1} max={120} aria-label="Age"
                        value={newClient.age}
                        onChange={e => setNewClient({ ...newClient, age: e.target.value })}
                        className="self-end bg-gray-800 text-white rounded-lg px-4 py-2.5 outline-none focus:ring-2 focus:ring-white border border-gray-700 text-sm placeholder-gray-600" />
                    ) : <div />}
                  </>
                )}
                {beltsOn && (
                  // Belt grading: the belt they join with (White for a beginner) and since when (default the start date below)
                  <>
                    <div>
                      <label className="text-xs text-gray-500 mb-1 block">Belt</label>
                      <select value={newClient.rank_id || defaultBeltId(beltRanks)} aria-label="Belt"
                        onChange={e => setNewClient({ ...newClient, rank_id: e.target.value })}
                        className="w-full bg-gray-800 text-white rounded-lg px-4 py-2.5 outline-none focus:ring-2 focus:ring-white border border-gray-700 text-sm">
                        {beltOptions(beltRanks).map(r => <option key={r.id} value={r.id}>{beltLabel(r)}</option>)}
                      </select>
                    </div>
                    <div>
                      <label className="text-xs text-gray-500 mb-1 block">Belt since</label>
                      <input type="date" aria-label="Belt since"
                        value={newClientBeltSince()}
                        onChange={e => setNewClient({ ...newClient, belt_since: e.target.value })}
                        className="w-full bg-gray-800 text-white rounded-lg px-4 py-2.5 outline-none focus:ring-2 focus:ring-white border border-gray-700 text-sm" />
                    </div>
                    {/* Belt since before Joined on: a soft note only (a transfer from another dojo), saving isn't blocked */}
                    {datesColumns && beltBeforeJoining(newClientBeltSince(), newClientJoined()) && (
                      <p data-testid="belt-before-joining" className="col-span-2 -mt-1 text-xs text-amber-400">{BELT_BEFORE_JOINING_NOTE}</p>
                    )}
                  </>
                )}
                {/* Login: not for martial arts students (studentLoginsOffered, 13 Dec) */}
                {studentLoginsOffered(businessType) && <>
                <div className="col-span-2">
                  <label className="text-xs text-gray-500 mb-1 block">Login (optional) · username + password</label>
                  <UsernameField value={newClient.username} fullName={newClient.full_name}
                    onChange={v => setNewClient({ ...newClient, username: v })} onStatus={setNewUsernameStatus}
                    placeholder="Username, e.g. anand.k (leave empty for no login)" />
                </div>
                {newClientLogin().kind !== 'none' && <div className="col-span-2 relative">
                  <input type={showNewClientPassword ? 'text' : 'password'} placeholder="Password (min 6)"
                    value={newClient.password}
                    onChange={e => setNewClient({ ...newClient, password: e.target.value })}
                    className="w-full bg-gray-800 text-white rounded-lg px-4 py-2.5 pr-10 outline-none focus:ring-2 focus:ring-white border border-gray-700 text-sm placeholder-gray-600" />
                  <button type="button" onClick={() => setShowNewClientPassword(!showNewClientPassword)}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-gray-500 hover:text-gray-300 transition">
                    {showNewClientPassword
                      ? <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor" className="w-4 h-4"><path strokeLinecap="round" strokeLinejoin="round" d="M3.98 8.223A10.477 10.477 0 001.934 12C3.226 16.338 7.244 19.5 12 19.5c.993 0 1.953-.138 2.863-.395M6.228 6.228A10.45 10.45 0 0112 4.5c4.756 0 8.773 3.162 10.065 7.498a10.523 10.523 0 01-4.293 5.774M6.228 6.228L3 3m3.228 3.228l3.65 3.65m7.894 7.894L21 21m-3.228-3.228l-3.65-3.65m0 0a3 3 0 10-4.243-4.243m4.242 4.242L9.88 9.88" /></svg>
                      : <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor" className="w-4 h-4"><path strokeLinecap="round" strokeLinejoin="round" d="M2.036 12.322a1.012 1.012 0 010-.639C3.423 7.51 7.36 4.5 12 4.5c4.638 0 8.573 3.007 9.963 7.178.07.207.07.431 0 .639C20.577 16.49 16.64 19.5 12 19.5c-4.638 0-8.573-3.007-9.963-7.178z" /><path strokeLinecap="round" strokeLinejoin="round" d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" /></svg>
                    }
                  </button>
                </div>}
                <p className="col-span-2 -mt-1 text-xs text-gray-500">
                  {(() => {
                    const l = newClientLogin()
                    if (l.kind === 'username') return <>{mw.one} logs in with username <span className="text-gray-300 font-medium">{l.shown}</span> and this password. Phone is for contact only.</>
                    if (l.kind === 'email') return <>{mw.one} logs in with: <span className="text-gray-300 font-medium">{l.shown}</span></>
                    if (l.kind === 'bad-email') return <span className="text-amber-400">Check the email, or leave it empty</span>
                    if (l.kind === 'bad-username') return null
                    return `No login: you enter their sessions and share progress. Give them a login any time from their page → ⋯ → Create login.`
                  })()}
                </p>
                </>}
                {datesColumns && (
                  // Past member (already left): Left on instead of a fee plan; saved archived, outside the limits
                  <label className="col-span-2 flex items-center gap-2 cursor-pointer">
                    <input type="checkbox" checked={newClient.past} data-testid="add-past"
                      onChange={e => setNewClient({ ...newClient, past: e.target.checked })}
                      className="w-4 h-4 accent-orange-500" />
                    <span className="text-sm text-gray-300">Past {mw.one.toLowerCase()} (already left)</span>
                  </label>
                )}
                {datesColumns && (
                  <div className={newClientPast() ? '' : 'col-span-2'}>
                    <label className="text-xs text-gray-500 mb-1 block">Joined on</label>
                    <input type="date" aria-label="Joined on" data-testid="add-joined" max={localDateIso()}
                      value={newClientJoined()}
                      onChange={e => setNewClient({ ...newClient, joined_on: e.target.value })}
                      className="w-full bg-gray-800 text-white rounded-lg px-4 py-2.5 outline-none focus:ring-2 focus:ring-white border border-gray-700 text-sm" />
                  </div>
                )}
                {newClientPast() && (
                  <div>
                    <label className="text-xs text-gray-500 mb-1 block">Left on</label>
                    <input type="date" aria-label="Left on" data-testid="add-left" max={localDateIso()}
                      value={newClient.left_on}
                      onChange={e => setNewClient({ ...newClient, left_on: e.target.value })}
                      className="w-full bg-gray-800 text-white rounded-lg px-4 py-2.5 outline-none focus:ring-2 focus:ring-white border border-gray-700 text-sm" />
                  </div>
                )}
                {newClientPast() && (
                  <p className="col-span-2 -mt-1 text-xs text-gray-500">
                    Saved in Archived, with no fee plan. Doesn&apos;t use one of your {clientLimit} places.
                  </p>
                )}
                {!newClientPast() && fees && (<>
                <select
                  value={newClient.plan_type}
                  onChange={e => setNewClient({ ...newClient, plan_type: e.target.value })}
                  className="bg-gray-800 text-white rounded-lg px-4 py-2.5 outline-none focus:ring-2 focus:ring-white border border-gray-700 text-sm">
                  <option>1 Month</option>
                  <option>3 Months</option>
                  <option>6 Months</option>
                  <option>1 Year</option>
                </select>
                {multiCountry ? (
                  // Currency of this payment (and the member's default), from the gym's allowed currencies
                  <div className="flex gap-2 min-w-0">
                    <select aria-label="Currency" value={newClientPlace().currency}
                      onChange={e => setNewClient({ ...newClient, currency: e.target.value })}
                      className="shrink-0 bg-gray-800 text-white rounded-lg px-2 py-2.5 outline-none focus:ring-2 focus:ring-white border border-gray-700 text-sm">
                      {CURRENCIES.filter(c => allowedCurrencies.includes(c.code)).map(c => <option key={c.code} value={c.code}>{c.code}</option>)}
                    </select>
                    <input type="number" placeholder={`Amount (${currencySymbol(newClientPlace().currency)})`}
                      value={newClient.amount_paid}
                      onChange={e => setNewClient({ ...newClient, amount_paid: e.target.value })}
                      className="w-full min-w-0 bg-gray-800 text-white rounded-lg px-4 py-2.5 outline-none focus:ring-2 focus:ring-white border border-gray-700 text-sm placeholder-gray-600" />
                  </div>
                ) : (
                  <input type="number" placeholder={currency ? `Amount (${currencySymbol(currency)})` : 'Amount'}
                    value={newClient.amount_paid}
                    onChange={e => setNewClient({ ...newClient, amount_paid: e.target.value })}
                    className="bg-gray-800 text-white rounded-lg px-4 py-2.5 outline-none focus:ring-2 focus:ring-white border border-gray-700 text-sm placeholder-gray-600" />
                )}
                <div>
                  <label className="text-xs text-gray-500 mb-1 block">Start Date</label>
                  <input type="date"
                    value={newClient.start_date}
                    onChange={e => setNewClient({ ...newClient, start_date: e.target.value })}
                    className="w-full bg-gray-800 text-white rounded-lg px-4 py-2.5 outline-none focus:ring-2 focus:ring-white border border-gray-700 text-sm" />
                </div>
                <div>
                  <label className="text-xs text-gray-500 mb-1 block">End Date (auto-calculated)</label>
                  <input type="date"
                    value={newClient.end_date}
                    onChange={e => setNewClient({ ...newClient, end_date: e.target.value })}
                    className="w-full bg-gray-800 text-white rounded-lg px-4 py-2.5 outline-none focus:ring-2 focus:ring-white border border-gray-700 text-sm" />
                </div>
                {newClient.start_date && (
                  <p className="col-span-2 -mt-1 text-xs text-gray-400">
                    Membership: {formatDate(newClient.start_date, country, 'medium')}
                    {newClient.end_date ? ` → ${formatDate(newClient.end_date, country, 'medium')}` : ''}
                  </p>
                )}
                </>)}
                {!newClientPast() && fees && (() => {
                  const payment = addPayment()
                  const price = parseAmount(newClient.amount_paid), now = parseAmount(payment.lines[0].paying)
                  const cur = multiCountry ? newClientPlace().currency : currency
                  return (
                    <div className="col-span-2 border border-gray-800 rounded-lg p-3 space-y-3" data-testid="add-payment">
                      <div className="flex gap-1.5" role="group" aria-label="Payment">
                        {[false, true].map(notPaid => (
                          <button key={String(notPaid)} type="button" aria-pressed={addPay.notPaid === notPaid} data-testid={notPaid ? 'add-not-paid' : 'add-paid'}
                            onClick={() => { setAddRefUsed(null); setAddPay({ ...addPay, notPaid }) }}
                            className={`min-h-[40px] px-3.5 rounded-full border text-sm transition ${addPay.notPaid === notPaid ? 'bg-white border-white text-gray-900' : 'border-gray-700 text-gray-300'}`}>
                            {notPaid ? 'Not paid yet' : 'Paid'}
                          </button>
                        ))}
                      </div>
                      {addPay.notPaid ? (
                        <p className="text-xs text-gray-400">{price ? `${formatMoneyExact(price / 100, cur)} stays due. No receipt.` : 'Enter the amount above: it stays due.'}</p>
                      ) : !price ? (
                        <p className="text-xs text-gray-500">Enter the amount above. Without one, no payment is saved.</p>
                      ) : (<>
                        <label className="block text-xs text-gray-400">Paying now ({currencySymbol(cur)})
                          <input type="number" inputMode="decimal" min="0" step="any" data-testid="paying-now" value={payment.lines[0].paying}
                            onChange={e => setAddPay({ ...addPay, paying: e.target.value })}
                            className="mt-1 w-full bg-gray-800 text-white rounded-lg px-3 py-2 outline-none focus:ring-2 focus:ring-orange-500 border border-gray-700 text-sm" />
                        </label>
                        {now !== null && now < price && <p className="text-xs text-amber-300" data-testid="pay-stays-due">{formatMoneyExact((price - now) / 100, cur)} stays due</p>}
                        <PaymentFields today={companyToday} country={country} value={{ paidOn: payment.paidOn, mode: payment.mode, ref: payment.ref }}
                          onChange={patch => { setAddRefUsed(null); setAddPay({ ...addPay, ...patch }) }} />
                      </>)}
                    </div>
                  )
                })()}
                {/* Dojo: no diet plan, and every student is a PT client (saved as 'pt' below and in create-user) */}
                {!dojo && <textarea placeholder="Diet plan (optional)"
                  value={newClient.diet_plan}
                  onChange={e => setNewClient({ ...newClient, diet_plan: e.target.value })}
                  rows={2}
                  className="col-span-2 bg-gray-800 text-white rounded-lg px-4 py-2.5 outline-none focus:ring-2 focus:ring-white border border-gray-700 text-sm resize-none placeholder-gray-600" />}
                {/* Gyms with self-training on (24 Nov): one required choice instead of the PT checkbox */}
                {!dojo && selfTrainingGym && selfColumn && (
                  <fieldset className="col-span-2" data-testid="training-type">
                    <legend className="text-xs text-gray-500 mb-1.5">Training type</legend>
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                      {TRAINING_TYPES.map(t => {
                        const on = newClient.training === t.value
                        return (
                          <button key={t.value} type="button" aria-pressed={on} data-testid={`training-${t.value}`}
                            onClick={() => setNewClient({ ...newClient, training: t.value, client_type: t.value === 'pt' ? 'pt' : 'member' })}
                            className={`text-left rounded-lg border px-3 py-2.5 min-h-[44px] transition ${on
                              ? t.value === 'pt' ? 'border-purple-500 bg-purple-950/40' : t.value === 'self' ? 'border-teal-500 bg-teal-950/40' : 'border-gray-400 bg-gray-800'
                              : 'border-gray-700 bg-gray-800/40 hover:border-gray-500'}`}>
                            <span className="block text-sm text-white font-medium">{t.label}</span>
                            <span className="block text-[11px] text-gray-400">{t.help}</span>
                          </button>
                        )
                      })}
                    </div>
                  </fieldset>
                )}
                {!dojo && !(selfTrainingGym && selfColumn) && <label className="col-span-2 flex items-center gap-3 cursor-pointer py-1">
                  <input type="checkbox"
                    checked={newClient.client_type === 'pt'}
                    onChange={e => setNewClient({ ...newClient, client_type: e.target.checked ? 'pt' : 'member' })}
                    className="w-4 h-4 rounded border-gray-600 bg-gray-800 accent-purple-500" />
                  <span className="text-sm text-gray-300">Personal Training (PT) member</span>
                </label>}
                {/* Coach for this member: picked from the gym's coaches (no free text). PT: primary coach; regular member: optional */}
                {!coachCompany && activeCoaches.length > 0 && (
                  <div className="col-span-2">
                    <label className="text-xs text-gray-500 mb-1 block">{dojo ? `${sw.one} (optional)` : newClient.client_type === 'pt' ? 'Primary coach' : 'Trainer (optional)'}</label>
                    <select
                      value={newClient.primary_coach_id}
                      onChange={e => setNewClient({ ...newClient, primary_coach_id: e.target.value })}
                      className="w-full bg-gray-800 text-white rounded-lg px-4 py-2.5 outline-none focus:ring-2 focus:ring-white border border-gray-700 text-sm">
                      <option value="">No primary {sw.one.toLowerCase()}</option>
                      {activeCoaches.map(c => <option key={c.id} value={c.id}>{c.full_name}</option>)}
                    </select>
                  </div>
                )}
              </div>
              {message && (
                <p data-testid="add-member-message" className={`text-sm mt-3 ${message.includes('Error') ? 'text-red-400' : 'text-green-400'}`}>{message}</p>
              )}
              {addRefUsed && <div className="mt-3"><UsedRefWarning used={addRefUsed} country={country} /></div>}
              <div className="flex gap-2 mt-4">
                <button data-testid="add-member-save" onClick={handleCreateClient} disabled={saving}
                  className="flex-1 bg-white hover:bg-gray-100 text-gray-900 font-semibold py-2.5 rounded-lg transition disabled:opacity-50 text-sm">
                  {saving ? 'Creating...' : addRefUsed ? 'Create anyway' : `Create ${mw.one}`}
                </button>
                <button onClick={closeAddForm}
                  className="px-4 py-2.5 border border-gray-700 rounded-lg text-gray-400 hover:bg-gray-800 text-sm transition">
                  Cancel
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

    </div>
  )
}
