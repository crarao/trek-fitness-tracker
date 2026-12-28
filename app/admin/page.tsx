'use client'

import { useEffect, useRef, useState, type ReactNode } from 'react'
import { supabase } from '@/lib/supabase'
import { hasTakenPayments, TOOK_PAYMENTS_MESSAGE } from '@/lib/delete-records'
import { useRouter } from 'next/navigation'
import Link from 'next/link'
import { type Country, COUNTRIES, normalizeCountry, currencyForCountry, formatDate, localDateIso, daysUntil } from '@/lib/locale'
import { CURRENCIES, normalizeCurrency } from '@/lib/currency'
import { type PhoneCountry, validLocalDigits, loginEmailFor, staffLogin, isPhoneLogin, displayPhone, phoneHint, shownEmail, isGeneratedLogin, usernameOf } from '@/lib/phone'
import CountryCodePicker from '@/app/country-code-picker'
import { AI_FEATURES, AI_COST_ALERT_INR, USD_TO_INR, inr } from '@/lib/ai-pricing'
import { type CompanyType, COMPANY_TYPES, companyType, isCoachCompany, companyTypeLabel, managersAllowed, isSoloDojo, defaultOwnerWord } from '@/lib/company-type'
import { type BusinessType, BUSINESS_TYPES, businessType, businessTypeLabel, isDojo, studentLoginsOffered } from '@/lib/labels'
import { dojoPtLimitWarning } from '@/lib/pt-limit'
import BranchesEditor from '@/app/branches-editor'
import { parseBranchLimit } from '@/lib/batches'
import BeltsEditor from '@/app/belts-editor'
import { ParentFormEditor } from '@/app/parent-form-link'
import SubscriptionPaymentsEditor from '@/app/subscription-payments-editor'
import MoneyTab from '@/app/admin/money-tab'
import { cleanUpiId, upiProblem } from '@/lib/guardian'
import { slugFromName, cleanSlugInput, slugProblem, slugTaken, slugTakenMessage, isSlugConflict, loginLinkPreview } from '@/lib/company-slug'
import { gymAddress } from '@/lib/tenant'
import { CLIENT_SETTING_ROWS, CLIENT_SETTING_GROUPS, getClientSettings, clientSettingsToStore, selfTrainingProblem, defaultClientSettings } from '@/lib/clientSettings'
import { setupFields, setupChanges, copySources, relatedText, type RelatedPlan } from '@/lib/company-setup'
import { loadRelatedPlan, copyRelated, relatedResultText } from '@/lib/company-setup-copy'
import { type BrandingKind, uploadBranding } from '@/lib/branding-upload'
import { bannerFor, taglineFor, bannerShowsBranding } from '@/lib/login-branding'
import { isPlaceholderOwnerName } from '@/lib/owner-name'
import { partnerWordProblem, DEFAULT_PARTNER_WORD } from '@/lib/staff-permissions'
import { type UsagePlan, type UsageMembership, type Health, type CompanyUsage, companyUsage, actionsFor, sortActions, onePerGym, sortUsage } from '@/lib/platform-usage'
import { readAllRows } from '@/lib/read-all'
import { type CompanyCounts, flagLabel, trend, billable } from '@/lib/admin-activity'
import { PlanOverview, PlanBilling, COMPANY_PLAN_COLUMNS } from '@/app/admin/company-plan'
import { type CataloguePlan, type CompanyPlan, type PlanValue, customDiffs, planChip, monthlyPricePaise, founderSpotsLeft, planValues } from '@/lib/plan-catalogue'
import { formatPaise } from '@/lib/billing-plans'

type Company = {
  id: string
  name: string
  email: string
  phone: string
  trial_start: string
  trial_end: string
  is_active: boolean
  created_at: string
  feedback_enabled: boolean
  ai_insights_enabled: boolean
  ai_diet_enabled?: boolean | null   // AI diet chart on/off (column added 25 Oct; absent before the SQL)
  membership_reports_enabled?: boolean | null   // membership section in the gym monthly report (supabase/migrations/20261208150000_monthly_reports.sql; absent before the SQL, default off)
  fees_enabled?: boolean | null         // 13 Dec plans and tiers: off = no fees anywhere (lib/features.ts); absent before the SQL
  collections_enabled?: boolean | null  // 13 Dec: Collections / cash with staff (schools), needs fees
  staff_attendance_enabled?: boolean | null   // staff check-in, shifts, places (20 Dec; absent before its SQL)
  staff_late_grace_min?: number | null        // minutes after a shift's start before a check-in counts as Late (default 10)
  sensei_limit?: number | null          // v3 13 Dec: coach / sensei logins allowed (null = no limit; Solo plan 1)
  staff_photos_enabled?: boolean | null   // owner / partner / sensei photos (db/2026-12-07-staff-photos.md; absent before the SQL, default off)
  ai_plans_enabled?: boolean | null  // AI weekly plans on/off (column added 26 Oct; absent before the SQL)
  session_notes_enabled: boolean
  client_limit: number
  is_trial: boolean
  notes: string | null
  client_module_enabled: boolean
  pt_limit: number | null
  partner_limit?: number | null   // owner-level partner logins allowed (column added 30 Oct, default 2)
  partner_word?: string | null    // the gym's word for a partner login, e.g. "Manager" (null = "Partner"; 8 Dec, #125)
  owner_word?: string | null      // the owner's title in the header (null = "Owner", "Master" for a solo dojo; 12 Dec)
  sensei_logins_enabled?: boolean | null // solo dojo: the master may add senseis (12 Dec; absent before its SQL)
  owner_branches_enabled?: boolean | null // the owner adds their own branches (12 Dec; supabase/migrations/20261212140000_owner_branches.sql)
  branch_limit?: number | null            // most active branches the owner may have (null = no limit)
  country: string | null          // home country (IN | AE | US | CA)
  currency?: string | null        // base currency; always one of allowed_currencies
  multi_country_enabled?: boolean | null  // clients from several countries / currencies (absent before db/2026-11-01-multi-country.md)
  allowed_currencies?: string[] | null    // currencies this company takes payments in
  is_test?: boolean | null   // test account: left out of the Dashboard (column added 25 Oct; absent before the SQL)
  company_type?: string | null   // 'gym' | 'coach' (individual coach). lib/company-type.ts; absent before the SQL
  slug?: string | null   // branded login link getcoachboard.com/login/<slug>, lib/company-slug.ts
  logo_url?: string | null     // gym logo / login banner (uploaded in the edit panel, lib/branding-upload.ts)
  banner_url?: string | null
  logo_needs_dark_bg?: boolean | null  // white-on-black logo: reports and coach pages put it on a dark strip (17 Dec; absent before its SQL)
  banner_has_branding?: boolean | null // banner already has the gym's name / logo (absent before db/2026-10-31-banner-branding.md)
  business_type?: string | null
  upi_id?: string | null   // dojo fee reminders (absent before db/2026-11-07-upi-id.md)
  grading_enabled?: boolean | null // belt grading (absent before supabase/migrations/20261110120000_belt_grading.sql)
  client_settings?: Record<string, unknown> | null // client app switches, lib/clientSettings.ts (absent before db/2026-11-19-client-view.md)
}

type ContactRequest = {
  id: string
  created_at: string
  name: string
  email: string
  phone: string | null
  business: string | null
  message: string | null
  status: 'new' | 'contacted'
}

type Client = {
  id: string
  full_name: string
  email: string
  phone?: string | null
  company_id: string
  company_name?: string
  created_at: string
  archived_at: string | null
  client_type: string | null
}

type AdminMembership = UsageMembership & { start_date: string; end_date: string; plan_type?: string | null }

const HEALTH_STYLE: Record<Health, { dot: string; label: string; text: string }> = {
  active: { dot: 'bg-green-500', label: 'Active', text: 'text-green-400' },
  quiet: { dot: 'bg-amber-400', label: 'Quiet', text: 'text-amber-400' },
  dormant: { dot: 'bg-red-500', label: 'Dormant', text: 'text-red-400' },
}

// Latest membership's state for a client (same rule as the coach dashboard: expiring = 7 days or less)
function membershipState(ms: AdminMembership[]): 'active' | 'expiring' | 'expired' | 'none' {
  if (!ms.length) return 'none'
  const latest = [...ms].sort((a, b) => b.start_date.localeCompare(a.start_date) || (b.created_at || '').localeCompare(a.created_at || ''))[0]
  const left = daysUntil(latest.end_date)
  if (left == null) return 'none'
  return left < 0 ? 'expired' : left <= 7 ? 'expiring' : 'active'
}

type Partner = {
  id: string
  full_name: string
  phone: string
  email?: string | null
  archived_at?: string | null
}

// Client app setup: a coloured left edge per kind of client (same colours as the PT / Self badges)
// Company edit tabs (13 Dec)
type EditTab = 'overview' | 'identity' | 'plan' | 'features' | 'limits' | 'setup'
const EDIT_TABS: { key: EditTab; label: string }[] = [
  { key: 'overview', label: 'Overview' }, { key: 'identity', label: 'Identity' }, { key: 'plan', label: 'Plan' },
  { key: 'features', label: 'Features' }, { key: 'limits', label: 'Limits' }, { key: 'setup', label: 'Setup' },
]

const GROUP_ACCENT: Record<string, string> = {
  app: 'border-l-orange-500', pt: 'border-l-purple-500', self: 'border-l-teal-500', member: 'border-l-gray-400',
  account: 'border-l-gray-500', staff: 'border-l-sky-500',
}

// Company edit (25 Nov): every group of switches is one of these cards, grouped by who it affects
function SettingsCard({ accent, title, subtitle, right, dim, testId, children }: {
  accent: string; title: string; subtitle: string; right?: ReactNode; dim?: boolean; testId?: string; children?: ReactNode
}) {
  return (
    <div data-testid={testId}
      className={`rounded-xl border border-gray-600 bg-gray-800/40 overflow-hidden border-l-4 ${accent} ${dim ? 'opacity-50' : ''}`}>
      <div className={`flex justify-between items-start gap-3 bg-gray-800 px-3 py-2.5 ${children ? 'border-b border-gray-700' : ''}`}>
        <div>
          <p className="text-base text-white font-semibold">{title}</p>
          <p className="text-xs text-gray-400">{subtitle}</p>
        </div>
        {right}
      </div>
      {children}
    </div>
  )
}

// One ON / OFF switch with its label (the same look everywhere in the company edit panel)
function SwitchRow({ label, help, on, onClick, disabled, onText = 'ON', offText = 'OFF', onClass = 'bg-green-950 border-green-700 text-green-400', testId }: {
  label: string; help: string; on: boolean; onClick: () => void; disabled?: boolean
  onText?: string; offText?: string; onClass?: string; testId?: string
}) {
  return (
    <div className="flex justify-between items-center gap-3 bg-gray-800/50 rounded-xl px-3 py-2.5" data-testid={testId}>
      <div className="min-w-0">
        <p className="text-sm text-white">{label}</p>
        <p className="text-xs text-gray-500">{help}</p>
      </div>
      <button type="button" disabled={disabled} aria-pressed={on} aria-label={label} onClick={onClick}
        className={`shrink-0 px-4 py-1.5 rounded-lg text-xs font-medium transition border disabled:opacity-40 ${on ? onClass : 'bg-gray-800 border-gray-700 text-gray-500'}`}>
        {on ? onText : offText}
      </button>
    </div>
  )
}

export default function AdminPage() {
  const router = useRouter()
  const [companies, setCompanies] = useState<Company[]>([])
  // Active branches per company (#77; pricing is per branch). Empty before the branches SQL
  const [branchCounts, setBranchCounts] = useState<Record<string, number>>({})
  const fetchBranchCounts = async () => {
    const { data, error } = await supabase.from('branches').select('company_id, is_archived')
    if (error) return
    const n: Record<string, number> = {}
    for (const b of (data || []) as { company_id: string; is_archived: boolean }[]) if (!b.is_archived) n[b.company_id] = (n[b.company_id] || 0) + 1
    setBranchCounts(n)
  }
  const [clients, setClients] = useState<Client[]>([])
  // Members on an open hold (member_holds): profile ids; null = table not there yet (line not shown)
  const [heldIds, setHeldIds] = useState<Set<string> | null>(null)
  const [loading, setLoading] = useState(true)
  const [activeTab, setActiveTab] = useState<'dashboard' | 'money' | 'companies' | 'clients' | 'requests'>('dashboard')
  // Dashboard + Clients tab data: all memberships (super admin can read them) and plans assigned per company
  const [memberships, setMemberships] = useState<AdminMembership[]>([])
  const [planRows, setPlanRows] = useState<UsagePlan[] | null>(null)
  // Sessions / attendance / leads per gym and each gym's last sign-in (server route)
  const [activity, setActivity] = useState<{ work: UsagePlan[]; lastLogin: Record<string, string>; counts: Record<string, CompanyCounts>; signInsComplete: boolean } | null>(null)
  const [activityError, setActivityError] = useState(false)
  const [companySort, setCompanySort] = useState<'attention' | 'name'>('attention')
  const [planLoadError, setPlanLoadError] = useState('')
  // Clients or fee periods couldn't be read: the numbers that count them are not right
  const [membersLoadError, setMembersLoadError] = useState(false)
  // AI cost rows (this + last month) and estimated data stored, per gym — from /api/admin/costs
  const [costs, setCosts] = useState<{
    aiReady: boolean
    ai: { company_id: string | null; client_id?: string | null; feature: string; cost_usd: number; created_at: string }[]
    storage: Record<string, { rows: number; bytes: number }>
  } | null>(null)
  const [costsError, setCostsError] = useState('')
  // Clients tab: grouped by company
  const [clientSearch, setClientSearch] = useState('')
  const [clientFilter, setClientFilter] = useState<'all' | 'pt' | 'expired'>('all')
  const [showTestClients, setShowTestClients] = useState(false)
  // Dashboard: include test companies (for trying features, e.g. checking AI cost recording)
  const [dashIncludeTest, setDashIncludeTest] = useState(false)
  // Dashboard AI card: tap to see this month's AI cost by gym, then by member
  const [aiBreakdownOpen, setAiBreakdownOpen] = useState(false)
  const [aiOpenGym, setAiOpenGym] = useState<string | null>(null)
  const [collapsedCompanies, setCollapsedCompanies] = useState<Set<string>>(new Set())
  const [requests, setRequests] = useState<ContactRequest[]>([])
  const [showForm, setShowForm] = useState(false)
  const [newCompany, setNewCompany] = useState({ 
  name: '', 
  email: '', 
  adminPassword: '', 
  ownerName: '',                   // owner's own name (2 Dec): the dashboard header reads "Anand · Owner"
  phone: '',
  country: 'IN' as Country,
  currency: 'INR' as string,       // base currency, pre-filled from the country
  multi_country_enabled: false,
  allowed_currencies: ['INR'] as string[],
  login_phone_country: 'IN' as PhoneCountry, // country code of a phone admin login
  company_type: 'gym' as CompanyType,
  business_type: 'gym' as BusinessType,
  owner_word: '',                  // the owner's title ("Master"); empty = the default for the type (lib/company-type.ts)
  sensei_logins_enabled: false,    // solo dojo only: the master may add senseis (lib/company-type.ts coachLoginsAllowed)
  slug: '',
  slugEdited: false, // admin typed in the slug field: stop following the company name
  trial_start: localDateIso(),
  trial_end: localDateIso(7)
})
  const [saving, setSaving] = useState(false)
  const [message, setMessage] = useState('')
  // Copy setup from (12 Dec, lib/company-setup.ts): the company picked on Create company / in the edit panel, and what
  // its belts / activities / absence message would add (null = not worked out yet)
  const [newCopyFrom, setNewCopyFrom] = useState('')
  const [newCopyPlan, setNewCopyPlan] = useState<RelatedPlan | null>(null)
  const [editCopyFrom, setEditCopyFrom] = useState('')
  const [editCopyPlan, setEditCopyPlan] = useState<RelatedPlan | null>(null)
  const [copyingSetup, setCopyingSetup] = useState(false)
  // Company row saved but its admin login failed: retry reuses this row instead of creating a duplicate
  const [pendingCompanyId, setPendingCompanyId] = useState<string | null>(null)
  // Inline slug errors ("already used") for the create form and the edit panel
  const [newSlugError, setNewSlugError] = useState('')
  const [editSlugError, setEditSlugError] = useState('')
  const [showPasswordForm, setShowPasswordForm] = useState(false)
  const [passwordData, setPasswordData] = useState({ newPassword: '', confirmPassword: '' })
  const [passwordMessage, setPasswordMessage] = useState('')
  const [editingCompany, setEditingCompany] = useState<Company | null>(null)
  // Company edit tabs (13 Dec, plans and tiers): fits a phone; Save Changes stays under every tab
  const [editTab, setEditTab] = useState<EditTab>('overview')
  // Plan catalogue + every company's open plan row (supabase/migrations/20261213090000_plans_tiers.sql);
  // null = the SQL hasn't run yet (no chips, Plan tabs say so)
  const [catalogue, setCatalogue] = useState<CataloguePlan[] | null>(null)
  const [openPlanRows, setOpenPlanRows] = useState<CompanyPlan[]>([])
  // Company list filters (13 Dec)
  const [listFilter, setListFilter] = useState<{ plan: string; type: string; custom: boolean; trial: boolean }>({ plan: '', type: '', custom: false, trial: false })
  const [savingCompany, setSavingCompany] = useState(false)
  const [editMessage, setEditMessage] = useState('')
  const [companyPartners, setCompanyPartners] = useState<Partner[]>([])
  // Active coach logins of the company being edited (for the note when switching it to Individual coach)
  const [companyCoachCount, setCompanyCoachCount] = useState(0)
  // India: name + phone (phone is the login and default password). US: name + email login + password, phone optional
  const [newPartner, setNewPartner] = useState<{ full_name: string; phone: string; email: string; password: string; phone_country: PhoneCountry | '' }>({ full_name: '', phone: '', email: '', password: '', phone_country: '' })
  const [savingPartner, setSavingPartner] = useState(false)
  const [partnerMessage, setPartnerMessage] = useState('')
  const [partnerLimitInput, setPartnerLimitInput] = useState('')
  const [senseiLimitInput, setSenseiLimitInput] = useState('')
  const [partnerWordInput, setPartnerWordInput] = useState('')
  const [savingPartnerWord, setSavingPartnerWord] = useState(false)
  const [savingPartnerLimit, setSavingPartnerLimit] = useState(false)

  // Big centred messages (same style as the coach screens)
  const [toast, setToast] = useState<{ text: string; kind: 'success' | 'error' } | null>(null)
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const showToast = (text: string, kind: 'success' | 'error' = 'success') => {
    if (toastTimer.current) clearTimeout(toastTimer.current)
    setToast({ text, kind })
    toastTimer.current = setTimeout(() => setToast(null), 3000)
  }

  // In-app confirm box (browser confirm() pop-ups don't show in many in-app browsers)
  const [confirmBox, setConfirmBox] = useState<{ title: string; body: string; action: string; onConfirm: () => void } | null>(null)

  // Limit boxes keep raw text so they can be cleared while typing
  const [limitInput, setLimitInput] = useState('')
  const [ptLimitInput, setPtLimitInput] = useState('')

  // Password reset for the company admin and partner logins
  const [companyAdmins, setCompanyAdmins] = useState<Partner[]>([])
  const [resetTarget, setResetTarget] = useState<{ id: string; name: string } | null>(null)
  // Rename the owner login (2 Dec): older gyms were saved as "<Company> Admin"
  const [renameAdmin, setRenameAdmin] = useState<{ id: string; name: string } | null>(null)
  const [renamingAdmin, setRenamingAdmin] = useState(false)
  const [resetPasswordValue, setResetPasswordValue] = useState('')
  const [resettingPassword, setResettingPassword] = useState(false)
  // Logo / banner upload in the edit panel
  const [brandingBusy, setBrandingBusy] = useState<BrandingKind | null>(null)
  const [brandingError, setBrandingError] = useState('')
  const logoInput = useRef<HTMLInputElement>(null)
  const bannerInput = useRef<HTMLInputElement>(null)


  useEffect(() => { fetchAll() }, [])

  useEffect(() => {
    setEditTab(new URLSearchParams(window.location.search).get('tab') === 'plan' ? 'plan' : 'overview')
    setEditSlugError('')
    setBrandingError('')
    setRenameAdmin(null)
    if (!editingCompany) { setCompanyPartners([]); setCompanyAdmins([]); setResetTarget(null); return }
    supabase.from('profiles').select('id, full_name, phone, email, archived_at')
      .eq('company_id', editingCompany.id).eq('role', 'partner')
      .then(({ data }) => setCompanyPartners(data || []))
    supabase.from('profiles').select('id, full_name, phone')
      .eq('company_id', editingCompany.id).eq('role', 'company_admin')
      .then(({ data }) => setCompanyAdmins(data || []))
    supabase.from('profiles').select('id', { count: 'exact', head: true })
      .eq('company_id', editingCompany.id).eq('role', 'coach').is('archived_at', null)
      .then(({ count }) => setCompanyCoachCount(count ?? 0))
    setLimitInput(editingCompany.client_limit ? String(editingCompany.client_limit) : '')
    setPtLimitInput(editingCompany.pt_limit != null ? String(editingCompany.pt_limit) : '')
    setPartnerLimitInput(String(editingCompany.partner_limit ?? 2))
    setSenseiLimitInput(editingCompany.sensei_limit != null ? String(editingCompany.sensei_limit) : '')
    setPartnerWordInput(editingCompany.partner_word ?? '')
    setEditCopyFrom('')
    setEditCopyPlan(null)
    setResetTarget(null)
    setResetPasswordValue('')
  }, [editingCompany?.id])

  // From the Dashboard: open that company's edit panel on the Companies tab
  const openCompany = (id: string) => {
    const c = companies.find(x => x.id === id)
    if (!c) return
    setActiveTab('companies')
    setEditingCompany(c)
    setTimeout(() => document.getElementById(`company-${id}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 80)
  }

  // Work, sign-ins and activity counts per company (ROADMAP #129). A failure leaves the list as it
  // is (members, plans) with "Activity couldn't load" and Retry.
  const loadActivity = () => {
    setActivityError(false)
    fetch('/api/admin/activity')
      .then(async r => {
        const body = await r.json().catch(() => ({}))
        if (!r.ok) throw new Error(body.error || `HTTP ${r.status}`)
        setActivity({ work: body.work || [], lastLogin: body.lastLogin || {}, counts: body.counts || {}, signInsComplete: body.signInsComplete !== false })
      })
      .catch(() => { setActivity(null); setActivityError(true) })
  }

  // Plans (13 Dec): catalogue + open rows. An error = the SQL hasn't run yet
  const fetchPlans = async () => {
    const [cat, open] = await Promise.all([
      supabase.from('plan_catalogue').select('*').order('sort_order'),
      supabase.from('company_plans').select(COMPANY_PLAN_COLUMNS).is('ends_on', null),
    ])
    if (cat.error || open.error) { setCatalogue(null); setOpenPlanRows([]); return }
    setCatalogue((cat.data || []) as CataloguePlan[])
    setOpenPlanRows((open.data || []) as CompanyPlan[])
  }
  // After Apply plan / Reset to plan: the company's new values everywhere on this page (like Copy setup from)
  const handlePlanApplied = (id: string, patch: Record<string, PlanValue>, row: CompanyPlan | null) => {
    const merged = patch as Partial<Company>
    setCompanies(prev => prev.map(c => c.id === id ? { ...c, ...merged } : c))
    setEditingCompany(prev => prev && prev.id === id ? { ...prev, ...merged } : prev)
    if ('client_limit' in patch) setLimitInput(patch.client_limit != null ? String(patch.client_limit) : '')
    if ('pt_limit' in patch) setPtLimitInput(patch.pt_limit != null ? String(patch.pt_limit) : '')
    if ('partner_limit' in patch) setPartnerLimitInput(String(patch.partner_limit ?? 2))
    if ('sensei_limit' in patch) setSenseiLimitInput(patch.sensei_limit != null ? String(patch.sensei_limit) : '')
    if (row) setOpenPlanRows(prev => [...prev.filter(r => r.company_id !== id), row])
  }

  const fetchAll = async () => {
    const { data: companiesData } = await supabase
      .from('companies')
      .select('*')
      .order('created_at', { ascending: false })
    setCompanies(companiesData || [])
    fetchBranchCounts()
    fetchPlans()
    // From Super Admin → Plans: /admin?company=<id>&tab=plan opens that company's edit panel (Plan tab)
    {
      const wantId = new URLSearchParams(window.location.search).get('company')
      const want = wantId ? (companiesData || []).find((c: Company) => c.id === wantId) : null
      if (want) {
        setActiveTab('companies')
        setEditingCompany(want)
        setTimeout(() => document.getElementById(`company-${want.id}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 300)
      }
    }

    // All gyms' clients, open holds and fee periods, page by page: one read stops at 1,000 rows (ROADMAP #143)
    const [clientsRes, holdsRes, membershipsRes] = await Promise.all([
      readAllRows((a, b) => supabase
        .from('profiles')
        .select('*, companies:company_id(name)')
        .eq('role', 'client')
        .order('created_at', { ascending: false }).order('id').range(a, b)),
      readAllRows<{ profile_id: string }>((a, b) => supabase
        .from('member_holds').select('id, profile_id').is('ended_on', null).order('id').range(a, b)),
      readAllRows<AdminMembership>((a, b) => supabase
        .from('memberships')
        .select('id, profile_id, company_id, created_at, start_date, end_date, plan_type')
        .is('cancelled_at', null).order('id').range(a, b)),
    ])
    const clientsData = clientsRes.data
    setMembersLoadError(!!(clientsRes.error || membershipsRes.error))

    const mapped = (clientsData || []).map((c: any) => ({
      ...c,
      company_name: c.companies?.name || 'Unknown'
    }))
    setClients(mapped)
    // On hold now (lib/holds.ts): counted as billable (not archived), shown as "On hold N" per company
    setHeldIds(holdsRes.data ? new Set(holdsRes.data.map(h => h.profile_id)) : null)

    // Memberships across all gyms (for usage + client status) and plans assigned (server route)
    setMemberships(membershipsRes.data || [])
    fetch('/api/admin/plan-activity')
      .then(async r => {
        const body = await r.json().catch(() => ({}))
        if (!r.ok) throw new Error(body.error || `HTTP ${r.status}`)
        setPlanRows(body.plans || [])
        setPlanLoadError('')
      })
      .catch(e => { setPlanRows([]); setPlanLoadError('Plans assigned could not be loaded (' + e.message + ')') })
    loadActivity()
    fetch('/api/admin/costs')
      .then(async r => {
        const body = await r.json().catch(() => ({}))
        if (!r.ok) throw new Error(body.error || `HTTP ${r.status}`)
        setCosts(body)
        setCostsError('')
      })
      .catch(e => setCostsError('Costs could not be loaded (' + e.message + ')'))

    // Landing page contact form submissions (super admin only, via RLS)
    const { data: requestsData } = await supabase
      .from('contact_requests')
      .select('*')
      .order('created_at', { ascending: false })
    setRequests((requestsData as ContactRequest[]) || [])

    setLoading(false)
  }

  const toggleRequestStatus = async (r: ContactRequest) => {
    const status = r.status === 'new' ? 'contacted' : 'new'
    const { error } = await supabase.from('contact_requests').update({ status }).eq('id', r.id)
    if (!error) setRequests(prev => prev.map(x => (x.id === r.id ? { ...x, status } : x)))
  }

  // Not archived, real (non-test) companies: the Active Clients card and the Clients tab count
  // (the tab lists the same people unless "Show test accounts" is ticked)
  const testCompanyIds = new Set(companies.filter(c => c.is_test).map(c => c.id))
  const activeClientCount = clients.filter(c => !c.archived_at && !testCompanyIds.has(c.company_id)).length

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
  const { error } = await supabase.auth.updateUser({
    password: passwordData.newPassword
  })
  if (error) {
    setPasswordMessage('Error: ' + error.message)
  } else {
    setPasswordMessage('Password changed successfully! ✓')
    setPasswordData({ newPassword: '', confirmPassword: '' })
    setTimeout(() => {
      setShowPasswordForm(false)
      setPasswordMessage('')
    }, 2000)
  }
}

// Deactivate / activate a company (Dashboard action, Companies row). Nothing is deleted: is_active only;
// an inactive company is left out of the Dashboard. Asks first; a blocked update (0 rows) shows an error.
const handleToggleActive = (companyId: string, currentStatus: boolean) => {
  const name = companies.find(c => c.id === companyId)?.name || 'this company'
  setConfirmBox({
    title: currentStatus ? `Deactivate "${name}"?` : `Activate "${name}"?`,
    body: currentStatus
      ? 'It is marked Inactive and left out of the Dashboard. Nothing is deleted: its members, data and logins stay, and you can activate it again from the Companies tab.'
      : 'It is marked Active and shows on the Dashboard again.',
    action: currentStatus ? 'Deactivate' : 'Activate',
    onConfirm: async () => {
      const { data, error } = await supabase.from('companies').update({ is_active: !currentStatus }).eq('id', companyId).select('id')
      if (error || !data?.length) { showToast('Could not save: ' + (error?.message || 'not allowed'), 'error'); return }
      showToast(currentStatus ? `${name} deactivated` : `${name} activated`, 'success')
      if (editingCompany?.id === companyId) setEditingCompany({ ...editingCompany, is_active: !currentStatus })
      fetchAll()
    },
  })
}

  // The base currency is always allowed (DB check companies_base_currency_allowed backs this up)
  const withBase = (allowed: string[] | null | undefined, base: string) => {
    const list = (allowed || []).filter(c => CURRENCIES.some(x => x.code === c))
    return list.includes(base) ? list : [base, ...list]
  }

  // companies.owner_word exists (supabase/migrations/20261212120000_owner_word.sql): companies are read with *
  const ownerWordColumn = companies.some(c => 'owner_word' in c)
  // companies.sensei_logins_enabled exists (supabase/migrations/20261212130000_sensei_logins.sql)
  const senseiColumn = companies.some(c => 'sensei_logins_enabled' in c)

  // ---- Copy setup from (12 Dec, lib/company-setup.ts) ----
  const newCopySource = newCopyFrom ? companies.find(c => c.id === newCopyFrom) ?? null : null
  // Create company: picking a company fills the form's type, country, currencies and owner word from it (still editable)
  const pickNewCopyFrom = (id: string) => {
    setNewCopyFrom(id)
    setNewCopyPlan(null)
    const src = companies.find(c => c.id === id)
    if (!src) return
    const country = normalizeCountry(src.country)
    const currency = normalizeCurrency(src.currency || currencyForCountry(country))
    setNewCompany(n => ({
      ...n,
      company_type: companyType(src), business_type: businessType(src.business_type),
      country, login_phone_country: country, currency,
      multi_country_enabled: !!src.multi_country_enabled,
      allowed_currencies: withBase(src.allowed_currencies || [currency], currency),
      owner_word: src.owner_word || '',
      sensei_logins_enabled: !!src.sensei_logins_enabled,
    }))
    loadRelatedPlan(supabase, id, null).then(setNewCopyPlan).catch(() => setNewCopyPlan(null))
  }
  // Edit: picking shows what would change; "Copy" saves those settings straight away and adds belts / activities /
  // the absence message the company doesn't have. Other unsaved edits in the panel are kept.
  const editCopySource = editingCompany && editCopyFrom ? companies.find(c => c.id === editCopyFrom) ?? null : null
  const editCopyFields = editingCompany && editCopySource
    ? setupFields(editCopySource, companies.find(c => c.id === editingCompany.id) ?? editingCompany) : null
  const editCopyChanges = editingCompany && editCopyFields
    ? setupChanges(editCopyFields, companies.find(c => c.id === editingCompany.id) ?? editingCompany) : []
  const pickEditCopyFrom = (id: string) => {
    setEditCopyFrom(id)
    setEditCopyPlan(null)
    if (id && editingCompany) loadRelatedPlan(supabase, id, editingCompany.id).then(setEditCopyPlan).catch(() => setEditCopyPlan(null))
  }
  const handleCopySetup = async () => {
    if (!editingCompany || !editCopySource || !editCopyFields) return
    setCopyingSetup(true)
    const id = editingCompany.id
    const changed = Object.fromEntries(Object.entries(editCopyFields)
      .filter(([k]) => k === 'client_settings' ? editCopyChanges.some(c => c.key.startsWith('client_settings.')) : editCopyChanges.some(c => c.key === k)))
    if (Object.keys(changed).length) {
      const { data, error } = await supabase.from('companies').update(changed).eq('id', id).select('id')
      if (error || !data?.length) {
        setCopyingSetup(false)
        showToast('Could not copy: ' + (error?.message ?? 'not allowed by database rules'), 'error')
        return
      }
    }
    const r = await copyRelated(supabase, editCopySource.id, id)
    setCopyingSetup(false)
    const merged = { ...changed } as Partial<Company>
    setCompanies(prev => prev.map(c => c.id === id ? { ...c, ...merged } : c))
    setEditingCompany(prev => prev && prev.id === id ? { ...prev, ...merged } : prev)
    if ('client_limit' in changed) setLimitInput(changed.client_limit ? String(changed.client_limit) : '')
    if ('pt_limit' in changed) setPtLimitInput(changed.pt_limit != null ? String(changed.pt_limit) : '')
    if ('partner_limit' in changed) setPartnerLimitInput(String(changed.partner_limit ?? 2))
    if ('partner_word' in changed) setPartnerWordInput((changed.partner_word as string | null) ?? '')
    setEditCopyFrom('')
    setEditCopyPlan(null)
    const n = editCopyChanges.length
    const extra = relatedResultText(r)
    showToast(r.errors.length
      ? 'Some setup could not be copied: ' + r.errors.join('; ')
      : `Copied from ${editCopySource.name} ✓ ${[n ? `${n} setting${n === 1 ? '' : 's'}` : '', extra.replace(/^Copied /, '')].filter(Boolean).join(' · ')}`,
      r.errors.length ? 'error' : 'success')
  }

  const handleCreateCompany = async () => {
    setSaving(true)
    setMessage('')

    // Admin Login field accepts an email or a phone number (with the picked country code, lib/phone.ts)
    const loginInput = newCompany.email.trim()
    const asPhone = (raw: string) => {
      const local = validLocalDigits(newCompany.login_phone_country, raw)
      return local ? loginEmailFor(newCompany.login_phone_country, local) : ''
    }
    const resolvedEmail = loginInput
      ? (loginInput.includes('@') ? loginInput : asPhone(loginInput))
      : asPhone(newCompany.phone)

    // Check everything BEFORE saving, so a bad input can't leave a company without a login
    const problem = !newCompany.name.trim()
      ? 'Enter the company name'
      : !resolvedEmail
        ? `Enter a valid email or phone number (${phoneHint(newCompany.login_phone_country)}) for the admin login`
        : newCompany.adminPassword.length < 6
          ? 'Admin password must be at least 6 characters'
          : !newCompany.trial_start || !newCompany.trial_end
            ? 'Pick the trial start and end dates'
            : newCompany.trial_end < newCompany.trial_start
              ? 'Trial end must be on or after the start date'
              : ownerWordColumn && partnerWordProblem(newCompany.owner_word)
                ? 'Owner is called: ' + partnerWordProblem(newCompany.owner_word)
                : slugProblem(newCompany.slug)
    if (problem) {
      setMessage('Error: ' + problem)
      setSaving(false)
      return
    }

    // Slug must be free (a retry of a half-created company may keep its own slug)
    try {
      if (await slugTaken(supabase, newCompany.slug, pendingCompanyId)) {
        setNewSlugError(slugTakenMessage(newCompany.slug))
        setSaving(false)
        return
      }
    } catch (e) {
      setMessage('Error: could not check the slug (' + (e as Error).message + ')')
      setSaving(false)
      return
    }

    // Trial dates were shown on the form but not saved before (#33), so new companies looked expired
    const companyFields = {
      name: newCompany.name, email: resolvedEmail, phone: newCompany.phone,
      country: newCompany.country, currency: newCompany.currency,
      // Once db/2026-11-01-multi-country.md has run (the columns then come back with every company)
      ...(companies.some(c => 'allowed_currencies' in c) ? {
        multi_country_enabled: newCompany.multi_country_enabled,
        allowed_currencies: withBase(newCompany.allowed_currencies, newCompany.currency),
      } : {}),
      trial_start: newCompany.trial_start, trial_end: newCompany.trial_end, is_trial: true, is_active: true,
      slug: newCompany.slug,
      // Sent once the company_type column exists (or when it's an individual coach; the SQL must run first then)
      ...(newCompany.company_type === 'coach' || companies.some(c => 'company_type' in c) ? { company_type: newCompany.company_type } : {}),
      // companies.business_type already exists: martial_arts switches on the dojo wording (lib/labels.ts)
      business_type: newCompany.business_type,
      // The owner's title, once supabase/migrations/20261212120000_owner_word.sql has run (empty = the default)
      ...(ownerWordColumn ? { owner_word: newCompany.owner_word.trim().replace(/\s+/g, ' ') || null } : {}),
      // Sensei logins (solo dojo), once supabase/migrations/20261212130000_sensei_logins.sql has run
      ...(senseiColumn ? { sensei_logins_enabled: isSoloDojo(newCompany) && newCompany.sensei_logins_enabled } : {}),
      // Client app switches stored from the start (12 Dec), so the company keeps the defaults for its type even if
      // they change later (a solo dojo: Mark plan days done off). Only once the column exists.
      ...(companies.some(c => 'client_settings' in c)
        ? { client_settings: clientSettingsToStore(defaultClientSettings({ company_type: newCompany.company_type, business_type: newCompany.business_type })) } : {}),
      // Copy setup from (12 Dec): limits, switches and client app setup of the picked company. Type, country,
      // currencies and the owner word come from the form above (filled from it when picked, then editable).
      ...(newCopySource ? setupFields(newCopySource, newCopySource, { forCreate: true }) : {}),
    }
    const { data: company, error: companyError } = pendingCompanyId
      ? await supabase.from('companies').update(companyFields).eq('id', pendingCompanyId).select().single()
      : await supabase.from('companies').insert(companyFields).select().single()

    if (companyError) {
      if (isSlugConflict(companyError)) setNewSlugError(slugTakenMessage(newCompany.slug))
      else setMessage('Error: ' + companyError.message)
      setSaving(false)
      return
    }

    // Copy setup from: add the source's belts, class activities and absence message (only adds; a retry adds nothing twice)
    let copiedText = ''
    if (newCopySource) {
      const r = await copyRelated(supabase, newCopySource.id, company.id)
      copiedText = relatedResultText(r)
      if (r.errors.length) showToast('Some setup could not be copied: ' + r.errors.join('; '), 'error')
    }

    const response = await fetch('/api/create-user', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: resolvedEmail,
        password: newCompany.adminPassword,
        // the owner's name when given; else the old placeholder "<Company> Admin" (the dashboard shows just "Owner" for it)
        full_name: newCompany.ownerName.trim() || newCompany.name + ' Admin',
        company_id: company.id,
        role: 'company_admin'
      })
    })

    const result = await response.json()
    if (result.error) {
      setPendingCompanyId(company.id)
      setMessage('Error: Company saved, but the admin login could not be created (' + result.error + '). Fix it and tap Create again — it will reuse the same company, not make a new one.')
      setSaving(false)
      fetchAll()
      return
    }

    setPendingCompanyId(null)
    setMessage('Company created successfully!' + (newCopySource ? ` Setup copied from ${newCopySource.name}${copiedText ? ` (${copiedText.replace(/^Copied /, '')})` : ''}.` : ''))
    showToast('Company created ✓')
    setNewCopyFrom('')
    setNewCopyPlan(null)
    setNewCompany({ 
  name: '', 
  email: '', 
  adminPassword: '', 
  ownerName: '',                   // owner's own name (2 Dec): the dashboard header reads "Anand · Owner"
  phone: '',
  country: 'IN' as Country,
  currency: 'INR' as string,       // base currency, pre-filled from the country
  multi_country_enabled: false,
  allowed_currencies: ['INR'] as string[],
  login_phone_country: 'IN' as PhoneCountry, // country code of a phone admin login
  company_type: 'gym' as CompanyType,
  business_type: 'gym' as BusinessType,
  owner_word: '',                  // the owner's title ("Master"); empty = the default for the type (lib/company-type.ts)
  sensei_logins_enabled: false,    // solo dojo only: the master may add senseis (lib/company-type.ts coachLoginsAllowed)
  slug: '',
  slugEdited: false, // admin typed in the slug field: stop following the company name
  trial_start: localDateIso(),
  trial_end: localDateIso(7)
})
    setShowForm(false)
    setSaving(false)
    fetchAll()
  }

  const handleDeleteCompany = (companyId: string, companyName: string) => {
    setConfirmBox({
      title: `Delete "${companyName}"?`,
      body: 'This deletes the company, all its members and their logins. It cannot be undone.',
      action: 'Delete company',
      onConfirm: async () => {
        const response = await fetch('/api/delete-company', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ company_id: companyId })
        })
        const result = await response.json().catch(() => ({}))
        if (!response.ok || result.error) {
          showToast('Could not delete: ' + (result.error || 'server error'), 'error')
        } else {
          showToast(`${companyName} deleted`)
        }
        fetchAll()
      }
    })
  }

  const handleSaveCompany = async () => {
    if (!editingCompany) return
    const ownerWordError = 'owner_word' in editingCompany ? partnerWordProblem(editingCompany.owner_word || '') : null
    if (ownerWordError) { showToast('Owner is called: ' + ownerWordError, 'error'); return }
    const clientLimit = parseInt(limitInput, 10)
    if (!Number.isInteger(clientLimit) || clientLimit < 1) {
      showToast('Client limit must be a number, 1 or more', 'error')
      return
    }
    const ptLimit = ptLimitInput.trim() === '' ? null : parseInt(ptLimitInput, 10)
    if (ptLimit !== null && (!Number.isInteger(ptLimit) || ptLimit < 0)) {
      showToast('PT limit must be a number, or leave it empty for no limit', 'error')
      return
    }
    // Sensei limit (v3): empty = no limit
    const senseiCap = senseiLimitInput.trim() === '' ? null : parseInt(senseiLimitInput, 10)
    if (senseiCap !== null && (!Number.isInteger(senseiCap) || senseiCap < 0)) {
      showToast('Sensei limit must be a number, or leave it empty for no limit', 'error')
      return
    }
    // Slug: may stay empty only if it was never set (companies made before slugs); otherwise same rules as create
    const slug = editingCompany.slug || ''
    const savedSlug = companies.find(c => c.id === editingCompany.id)?.slug || ''
    if (slug || savedSlug) {
      const problem = slugProblem(slug)
      if (problem) { setEditSlugError(problem); return }
      if (slug !== savedSlug) {
        try {
          if (await slugTaken(supabase, slug, editingCompany.id)) { setEditSlugError(slugTakenMessage(slug)); return }
        } catch (e) {
          showToast('Could not check the slug: ' + (e as Error).message, 'error')
          return
        }
      }
    }
    const upiError = 'upi_id' in editingCompany ? upiProblem(editingCompany.upi_id) : ''
    if (upiError) { showToast(upiError, 'error'); return }
    setSavingCompany(true)
    const editBaseCurrency = normalizeCurrency(editingCompany.currency || currencyForCountry(normalizeCountry(editingCompany.country)))
    const { error } = await supabase
      .from('companies')
      .update({
        name: editingCompany.name,
        email: editingCompany.email,
        phone: editingCompany.phone,
        trial_start: editingCompany.trial_start || null,
        trial_end: editingCompany.trial_end || null,
        is_active: editingCompany.is_active,
        feedback_enabled: editingCompany.feedback_enabled,
        ai_insights_enabled: editingCompany.ai_insights_enabled,
        // Only once the ai_diet_enabled column exists (its value then comes back with the company)
        ...('ai_diet_enabled' in editingCompany ? { ai_diet_enabled: editingCompany.ai_diet_enabled !== false } : {}),
        ...('ai_plans_enabled' in editingCompany ? { ai_plans_enabled: editingCompany.ai_plans_enabled !== false } : {}),
        ...('staff_photos_enabled' in editingCompany ? { staff_photos_enabled: !!editingCompany.staff_photos_enabled } : {}),
        ...('membership_reports_enabled' in editingCompany ? { membership_reports_enabled: !!editingCompany.membership_reports_enabled } : {}),
        // Fees and Collections switches (13 Dec), once their columns exist
        ...('fees_enabled' in editingCompany ? { fees_enabled: editingCompany.fees_enabled !== false, collections_enabled: !!editingCompany.collections_enabled } : {}),
        // Sensei limit (v3), once its column exists
        ...('sensei_limit' in editingCompany ? { sensei_limit: senseiCap } : {}),
        // Staff attendance (20 Dec), once its columns exist; grace kept within 0–120 minutes
        ...('staff_attendance_enabled' in editingCompany ? {
          staff_attendance_enabled: !!editingCompany.staff_attendance_enabled,
          staff_late_grace_min: Math.max(0, Math.min(120, Math.round(Number(editingCompany.staff_late_grace_min ?? 10)) || 0)),
        } : {}),
        session_notes_enabled: editingCompany.session_notes_enabled,
        client_module_enabled: editingCompany.client_module_enabled,
        pt_limit: ptLimit,
        client_limit: clientLimit,
        is_trial: editingCompany.is_trial,
        notes: editingCompany.notes || null,
        country: normalizeCountry(editingCompany.country),
        currency: editBaseCurrency,
        // Once db/2026-11-01-multi-country.md has run
        ...('allowed_currencies' in editingCompany ? {
          multi_country_enabled: !!editingCompany.multi_country_enabled,
          allowed_currencies: withBase(editingCompany.allowed_currencies, editBaseCurrency),
        } : {}),
        // Only once the is_test column exists (its value then comes back with the company)
        ...('is_test' in editingCompany ? { is_test: !!editingCompany.is_test } : {}),
        // Only once the company_type column exists
        ...('company_type' in editingCompany ? { company_type: companyType(editingCompany) } : {}),
        // The owner's title (12 Dec), once its column exists; empty = the default for the type
        ...('owner_word' in editingCompany ? { owner_word: (editingCompany.owner_word || '').trim().replace(/\s+/g, ' ') || null } : {}),
        // Sensei logins (12 Dec): only means something for a solo dojo; once its column exists
        ...('sensei_logins_enabled' in editingCompany ? { sensei_logins_enabled: !!editingCompany.sensei_logins_enabled } : {}),
        // Owner can add branches + branch limit (12 Dec), once their columns exist
        ...('owner_branches_enabled' in editingCompany ? {
          owner_branches_enabled: !!editingCompany.owner_branches_enabled,
          branch_limit: editingCompany.branch_limit ?? null,
        } : {}),
        // Only when the super admin changed it: an empty value shows as General but stays empty until picked
        ...(editingCompany.business_type !== companies.find(c => c.id === editingCompany.id)?.business_type
          ? { business_type: businessType(editingCompany.business_type) } : {}),
        slug: slug || null,
        // Only once the upi_id column exists (db/2026-11-07-upi-id.md)
        ...('upi_id' in editingCompany ? { upi_id: cleanUpiId(editingCompany.upi_id) || null } : {}),
        // Client app setup (19 Nov): only once the column exists and only when a switch was changed here,
        // so saving other fields doesn't pin the defaults. Every switch is stored, as agreed with the gym.
        ...('client_settings' in editingCompany
          && editingCompany.client_settings !== companies.find(c => c.id === editingCompany.id)?.client_settings
          ? { client_settings: clientSettingsToStore(getClientSettings(editingCompany)) } : {}),
      })
      .eq('id', editingCompany.id)
    setSavingCompany(false)
    if (isSlugConflict(error)) {
      setEditSlugError(slugTakenMessage(slug))
      return
    }
    if (error) {
      showToast('Could not save: ' + error.message, 'error')
      return
    }
    setEditMessage('Saved! ✓')
    showToast('Company saved ✓')
    setTimeout(() => {
      setEditMessage('')
      setEditingCompany(null)
    }, 1500)
    fetchAll()
  }

  // Logo / banner: saved straight away (not with the panel's Save), so an upload is never lost
  const saveBranding = async (kind: BrandingKind, url: string | null) => {
    if (!editingCompany) return
    const id = editingCompany.id
    const column = kind === 'logo' ? 'logo_url' : 'banner_url'
    const { data, error } = await supabase.from('companies').update({ [column]: url }).eq('id', id).select('id')
    if (error || !data?.length) throw new Error(error?.message || 'Could not save it on the company')
    setEditingCompany(c => (c && c.id === id ? { ...c, [column]: url } : c))
    setCompanies(cs => cs.map(c => (c.id === id ? { ...c, [column]: url } : c)))
  }

  const handleBrandingFile = async (kind: BrandingKind, file: File | undefined) => {
    if (!editingCompany || !file) return
    setBrandingBusy(kind)
    setBrandingError('')
    try {
      const url = await uploadBranding(supabase, editingCompany.id, kind, file)
      await saveBranding(kind, url)
      showToast(kind === 'logo' ? 'Logo updated ✓' : 'Banner updated ✓')
    } catch (e) {
      setBrandingError((e as Error).message)
    } finally {
      setBrandingBusy(null)
    }
  }

  // Clears the link on the company; the file stays in storage
  // "Banner already shows the name and logo": saved straight away, like the images
  const handleBannerBrandingToggle = async (on: boolean) => {
    if (!editingCompany) return
    const id = editingCompany.id
    setBrandingError('')
    const { data, error } = await supabase.from('companies').update({ banner_has_branding: on }).eq('id', id).select('id')
    if (error || !data?.length) { setBrandingError('Could not save: ' + (error?.message || 'no change saved')); return }
    setEditingCompany(c => (c && c.id === id ? { ...c, banner_has_branding: on } : c))
    setCompanies(cs => cs.map(c => (c.id === id ? { ...c, banner_has_branding: on } : c)))
    showToast(on ? 'Login shows the banner on its own ✓' : 'Login shows the name on the banner ✓')
  }

  // "Logo needs dark background" (17 Dec): saved straight away, like the banner switch
  const handleLogoDarkToggle = async (on: boolean) => {
    if (!editingCompany) return
    const id = editingCompany.id
    setBrandingError('')
    const { data, error } = await supabase.from('companies').update({ logo_needs_dark_bg: on }).eq('id', id).select('id')
    if (error || !data?.length) { setBrandingError('Could not save: ' + (error?.message || 'no change saved')); return }
    setEditingCompany(c => (c && c.id === id ? { ...c, logo_needs_dark_bg: on } : c))
    setCompanies(cs => cs.map(c => (c.id === id ? { ...c, logo_needs_dark_bg: on } : c)))
    showToast(on ? 'Logo shows on a dark strip ✓' : 'Logo shows as it is ✓')
  }

  const handleBrandingRemove = async (kind: BrandingKind) => {
    setBrandingBusy(kind)
    setBrandingError('')
    try {
      await saveBranding(kind, null)
      showToast(kind === 'logo' ? 'Logo removed' : 'Banner removed: the stock photo shows')
    } catch (e) {
      setBrandingError((e as Error).message)
    } finally {
      setBrandingBusy(null)
    }
  }

  const handleRemoveTrial = async () => {
    if (!editingCompany) return
    setEditingCompany({ ...editingCompany, trial_start: '', trial_end: '', is_trial: false })
  }

  // Owner-level partner logins in use vs allowed (companies.partner_limit, default 2)
  const activePartnerCount = companyPartners.filter(p => !p.archived_at).length
  const partnerLimit = editingCompany?.partner_limit ?? 2
  const partnerLimitReached = activePartnerCount >= partnerLimit

  const handleAddPartner = async () => {
    if (!editingCompany) return
    const name = newPartner.full_name.trim()
    if (!name) { setPartnerMessage('Enter the partner\'s name'); return }
    // Staff login rule (lib/phone.ts staffLogin): India phone; other countries email + password, or phone with its code
    const home = normalizeCountry(editingCompany.country)
    const login = staffLogin(home, { phoneCountry: newPartner.phone_country || home, phone: newPartner.phone, email: newPartner.email, password: newPartner.password })
    if ('error' in login) { setPartnerMessage(login.error); return }
    const { email, password, phone, method } = login
    setSavingPartner(true)
    const response = await fetch('/api/create-user', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email,
        password,
        full_name: name,
        company_id: editingCompany.id,
        role: 'partner',
        phone: phone || null
      })
    })
    const result = await response.json()
    if (result.error) { setPartnerMessage('Error: ' + result.error); setSavingPartner(false); return }
    setNewPartner({ full_name: '', phone: '', email: '', password: '', phone_country: '' })
    setPartnerMessage(method === 'email'
      ? `Partner added! They log in with ${email} and the password you set.`
      : 'Partner added! Default password = phone number.')
    showToast('Partner added ✓')
    const { data } = await supabase.from('profiles').select('id, full_name, phone, email, archived_at')
      .eq('company_id', editingCompany.id).eq('role', 'partner')
    setCompanyPartners(data || [])
    setSavingPartner(false)
    setTimeout(() => setPartnerMessage(''), 3000)
  }

  // Partner limit saves on its own (Add partner unlocks straight away); create-user enforces it too
  const handleSavePartnerLimit = async () => {
    if (!editingCompany) return
    const limit = parseInt(partnerLimitInput, 10)
    if (!Number.isInteger(limit) || limit < 0 || limit > 20) {
      showToast('Partner limit must be a number from 0 to 20', 'error')
      return
    }
    setSavingPartnerLimit(true)
    const { data, error } = await supabase.from('companies')
      .update({ partner_limit: limit }).eq('id', editingCompany.id).select('id')
    setSavingPartnerLimit(false)
    if (error || !data?.length) { showToast('Could not save: ' + (error?.message ?? 'not allowed by database rules'), 'error'); return }
    setEditingCompany({ ...editingCompany, partner_limit: limit })
    setCompanies(prev => prev.map(c => c.id === editingCompany.id ? { ...c, partner_limit: limit } : c))
    showToast(`Partner limit set to ${limit} ✓`)
  }

  // The gym's word for a partner login (companies.partner_word; lib/staff-permissions.ts). Empty = "Partner".
  // Only the visible word changes: the login type stays 'partner'. Saves on its own, like the limit.
  const handleSavePartnerWord = async () => {
    if (!editingCompany) return
    const word = partnerWordInput.trim().replace(/\s+/g, ' ')
    const problem = partnerWordProblem(word)
    if (problem) { showToast(problem, 'error'); return }
    setSavingPartnerWord(true)
    const { data, error } = await supabase.from('companies')
      .update({ partner_word: word || null }).eq('id', editingCompany.id).select('id')
    setSavingPartnerWord(false)
    if (error || !data?.length) { showToast('Could not save: ' + (error?.message ?? 'not allowed by database rules'), 'error'); return }
    setEditingCompany({ ...editingCompany, partner_word: word || null })
    setCompanies(prev => prev.map(c => c.id === editingCompany.id ? { ...c, partner_word: word || null } : c))
    showToast(`Called "${word || DEFAULT_PARTNER_WORD}" in this gym ✓`)
  }

  // Owner login's name (profiles.full_name). Super admin may update any profile (RLS); .select() so a
  // blocked update (0 rows) shows as an error instead of looking saved
  const handleRenameAdmin = async () => {
    if (!renameAdmin) return
    const name = renameAdmin.name.trim().replace(/\s+/g, ' ')
    if (!name) return
    setRenamingAdmin(true)
    const { data, error } = await supabase.from('profiles').update({ full_name: name }).eq('id', renameAdmin.id).select('id')
    setRenamingAdmin(false)
    if (error || !data?.length) { showToast('Could not save the name. Try again.', 'error'); return }
    setCompanyAdmins(list => list.map(a => (a.id === renameAdmin.id ? { ...a, full_name: name } : a)))
    setRenameAdmin(null)
    showToast('Owner name saved ✓')
  }

  const handleRemovePartner = (partnerId: string, partnerName: string) => {
    setConfirmBox({
      title: `Remove partner "${partnerName}"?`,
      body: 'They will no longer be able to log in to this company.',
      action: 'Remove partner',
      onConfirm: async () => {
        // A login that entered, collected or voided a receipt stays (its name is on the receipts): turn it off instead
        const payments = await hasTakenPayments(supabase, partnerId)
        if (payments.error) { showToast('Could not remove: ' + (payments.error.message || 'their payments could not be checked'), 'error'); return }
        if (payments.taken) { showToast(TOOK_PAYMENTS_MESSAGE, 'error'); return }
        // .select() so a delete blocked by database rules (0 rows) isn't reported as done
        const { data, error } = await supabase.from('profiles').delete().eq('id', partnerId).select('id')
        if (error || !data?.length) { showToast(error ? 'Could not remove: ' + error.message : 'Could not remove: not allowed by database rules', 'error'); return }
        setCompanyPartners(prev => prev.filter(p => p.id !== partnerId))
        showToast(`${partnerName} removed`)
      }
    })
  }

  const handleResetLoginPassword = async () => {
    if (!resetTarget) return
    if (resetPasswordValue.length < 6) { showToast('Password must be at least 6 characters', 'error'); return }
    setResettingPassword(true)
    const response = await fetch('/api/reset-password', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ userId: resetTarget.id, newPassword: resetPasswordValue })
    })
    const result = await response.json().catch(() => ({}))
    setResettingPassword(false)
    if (!response.ok || result.error) {
      showToast('Could not reset: ' + (result.error || 'server error'), 'error')
      return
    }
    showToast(`Password reset for ${resetTarget.name} ✓`)
    setResetTarget(null)
    setResetPasswordValue('')
  }

  // New password box, shown right under the login whose Reset password was tapped (owner or partner:
  // they are on different tabs, so one shared box would open where it can't be seen)
  const resetLoginForm = (id: string) => resetTarget?.id === id && (
    <div className="bg-gray-800/60 border border-gray-700 rounded-xl p-3 space-y-2" data-testid="reset-login-form">
      <p className="text-xs text-gray-400">New password for <span className="text-white">{resetTarget.name}</span> (6+ characters)</p>
      <input type="text" autoFocus autoComplete="new-password" placeholder="New password"
        value={resetPasswordValue}
        onChange={e => setResetPasswordValue(e.target.value)}
        className="w-full bg-gray-800 text-white rounded-xl px-3 py-2 outline-none focus:ring-2 focus:ring-orange-500 border border-gray-700 text-sm placeholder-gray-600" />
      <div className="flex gap-2">
        <button onClick={handleResetLoginPassword} disabled={resettingPassword || resetPasswordValue.length < 6}
          className="flex-1 bg-orange-500 hover:bg-orange-400 text-white text-sm py-2 rounded-xl transition disabled:opacity-50">
          {resettingPassword ? 'Resetting...' : 'Reset password'}
        </button>
        <button onClick={() => { setResetTarget(null); setResetPasswordValue('') }}
          className="flex-1 bg-gray-800 hover:bg-gray-700 text-white text-sm py-2 rounded-xl transition">
          Cancel
        </button>
      </div>
    </div>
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
      {/* Header */}
      <div className="bg-gray-900 border-b border-gray-800 px-6 py-4 flex justify-between items-center">
        <div className="flex items-center gap-3">
          <div className="w-8 h-8 bg-orange-500 rounded-lg flex items-center justify-center">
            <span className="text-white text-sm font-bold">C</span>
          </div>
          <div>
            <h1 className="text-base font-bold text-white">CoachBoard</h1>
            <p className="text-xs text-gray-500">Super Admin</p>
          </div>
        </div>
<div className="flex gap-2">
  <button
    onClick={() => setShowPasswordForm(!showPasswordForm)}
    className="text-xs text-gray-500 hover:text-white border border-gray-700 hover:border-gray-500 px-3 py-1.5 rounded-lg transition">
    Settings
  </button>
  <button data-nav onClick={handleLogout}
    className="text-xs text-gray-500 hover:text-white border border-gray-700 hover:border-gray-500 px-3 py-1.5 rounded-lg transition">
    Logout
  </button>
</div>
      </div>

{showPasswordForm && (
  <div className="bg-gray-900 border-b border-gray-800 px-6 py-4">
    <div className="max-w-4xl mx-auto space-y-3">
      <p className="text-xs text-gray-500 uppercase tracking-wider mb-2">Change Password</p>
      <input
        type="password"
        placeholder="New password"
        value={passwordData.newPassword}
        onChange={e => setPasswordData({ ...passwordData, newPassword: e.target.value })}
        className="w-full bg-gray-800 text-white rounded-xl px-4 py-2.5 outline-none focus:ring-2 focus:ring-orange-500 border border-gray-700 text-sm" />
      <input
        type="password"
        placeholder="Confirm new password"
        value={passwordData.confirmPassword}
        onChange={e => setPasswordData({ ...passwordData, confirmPassword: e.target.value })}
        className="w-full bg-gray-800 text-white rounded-xl px-4 py-2.5 outline-none focus:ring-2 focus:ring-orange-500 border border-gray-700 text-sm" />
      {passwordMessage && (
        <p className={`text-sm ${passwordMessage.includes('✓') ? 'text-green-400' : 'text-red-400'}`}>
          {passwordMessage}
        </p>
      )}
      <button
        onClick={handleChangePassword}
        className="w-full bg-orange-500 hover:bg-orange-400 text-white font-semibold py-2.5 rounded-xl transition text-sm">
        Update Password
      </button>
    </div>
  </div>
)}

      <div className="max-w-4xl mx-auto px-6 py-6">
        {/* Stats */}
        <div className="grid grid-cols-2 gap-4 mb-8">
          <div className="bg-gray-900 rounded-2xl p-5 border border-gray-800">
            <p className="text-xs text-gray-500 uppercase tracking-wider mb-1">Total Companies</p>
            <p className="text-4xl font-bold text-orange-500">{companies.length}</p>
          </div>
          <div className="bg-gray-900 rounded-2xl p-5 border border-gray-800">
            <p className="text-xs text-gray-500 uppercase tracking-wider mb-1">Active Clients</p>
            {/* Not archived, real (non-test) companies only; the Clients tab still lists everyone */}
            <p className="text-4xl font-bold text-orange-500">{activeClientCount}</p>
          </div>
        </div>

        {/* Dojo plans: billable students, plan meter, snapshots (ROADMAP #122, app/admin/dojos) */}
        <Link href="/admin/dojos" data-testid="admin-dojos-link"
          className="mb-4 inline-flex items-center gap-2 min-h-[44px] px-4 rounded-xl border border-gray-700 text-sm text-gray-200 hover:border-orange-500 hover:text-white">
          Dojo plans · billable students →
        </Link>

        {/* Tabs */}
        <div className="flex flex-wrap gap-1 bg-gray-900 p-1 rounded-xl border border-gray-800 mb-6 w-fit max-w-full">
          {(['dashboard', 'money', 'companies', 'clients', 'requests'] as const).map(tab => (
            <button key={tab} onClick={() => setActiveTab(tab)}
              className={`px-5 py-2 text-sm font-medium rounded-lg transition ${activeTab === tab
                ? 'bg-orange-500 text-white'
                : 'text-gray-400 hover:text-white'}`}>
              {tab === 'dashboard'
                ? 'Dashboard'
                : tab === 'money'
                ? 'Money'
                : tab === 'companies'
                ? `Companies (${companies.length})`
                : tab === 'clients'
                  ? `Clients (${activeClientCount})`
                  : `Requests${requests.filter(r => r.status === 'new').length ? ` (${requests.filter(r => r.status === 'new').length} new)` : ''}`}
            </button>
          ))}
        </div>

        {/* MONEY TAB — CoachBoard income per month from the payments recorded per company (app/admin/money-tab.tsx) */}
        {activeTab === 'money' && <MoneyTab companies={companies} country="IN" onOpenCompany={openCompany} />}

        {/* DASHBOARD TAB — real (non-test) companies: are they using it, and what to do next */}
        {activeTab === 'dashboard' && (() => {
          if (loading) return <p className="text-gray-500 text-sm">Loading...</p>
          // Inactive (deactivated) companies are left out of the Dashboard; listed in a line at the bottom
          const inactive = companies.filter(c => !c.is_active && (dashIncludeTest || !c.is_test))
          const real = companies.filter(c => c.is_active && (dashIncludeTest || !c.is_test))
          const usage: CompanyUsage[] = real.map(c => companyUsage(c, clients, memberships, planRows || [], Date.now(), activity?.work, activity?.lastLogin[c.id] ?? null))
          // AI cost this calendar month and last, per gym (USD; shown in ₹ at a fixed rate)
          const monthStart = new Date(new Date().getFullYear(), new Date().getMonth(), 1).toISOString()
          const aiThis: Record<string, { usd: number; calls: number }> = {}
          const aiByFeature: Record<string, { usd: number; calls: number }> = {}
          // gym → member ('' = not recorded) → cost, uses, features
          const aiByGymMember: Record<string, Record<string, { usd: number; calls: number; features: Record<string, number> }>> = {}
          let aiLastUsd = 0
          for (const r of costs?.ai || []) {
            if (!r.company_id || (!dashIncludeTest && companies.find(c => c.id === r.company_id)?.is_test)) continue
            if (r.created_at >= monthStart) {
              const a = (aiThis[r.company_id] ??= { usd: 0, calls: 0 }); a.usd += Number(r.cost_usd); a.calls += 1
              const f = (aiByFeature[r.feature] ??= { usd: 0, calls: 0 }); f.usd += Number(r.cost_usd); f.calls += 1
              const gm = (aiByGymMember[r.company_id] ??= {})
              const m = (gm[r.client_id || ''] ??= { usd: 0, calls: 0, features: {} })
              m.usd += Number(r.cost_usd); m.calls += 1; m.features[r.feature] = (m.features[r.feature] || 0) + 1
            } else aiLastUsd += Number(r.cost_usd)
          }
          const aiTotal = Object.values(aiThis).reduce((t, a) => ({ usd: t.usd + a.usd, calls: t.calls + a.calls }), { usd: 0, calls: 0 })
          const storageBytes = real.reduce((n, c) => n + (costs?.storage[c.id]?.bytes || 0), 0)
          const mb = (b: number) => b < 1024 * 1024 ? `${Math.max(1, Math.round(b / 1024))} KB` : `${(b / 1024 / 1024).toFixed(1)} MB`
          const actions = onePerGym(sortActions([
            ...usage.flatMap(actionsFor),
            // AI cost high: no price per gym is stored yet, so a fixed ₹ line (lib/ai-pricing.ts)
            ...usage.filter(u => u.company.is_active && (aiThis[u.company.id]?.usd || 0) * USD_TO_INR > AI_COST_ALERT_INR).map(u => ({
              kind: 'ai-cost' as const, usage: u, tone: 'warn' as const, action: 'Review AI use',
              reason: `AI this month ${inr(aiThis[u.company.id].usd)} · ${aiThis[u.company.id].calls} uses (over ₹${AI_COST_ALERT_INR})`,
            })),
          ]))
          const live = usage.filter(u => u.company.is_active)
          const paying = live.filter(u => u.status === 'paid' && (u.daysLeft == null || u.daysLeft > 0)).length
          const trials = live.filter(u => u.status === 'trial' && (u.daysLeft == null || u.daysLeft > 0)).length
          const members = usage.reduce((n, u) => n + u.members, 0)
          const testCount = companies.filter(c => c.is_test).length
          const toneCls = { good: 'border-green-800 bg-green-950/30', warn: 'border-amber-800 bg-amber-950/20', bad: 'border-red-900 bg-red-950/30' }
          const actionCls = { good: 'bg-green-600 text-white', warn: 'bg-amber-500 text-gray-950', bad: 'bg-red-600 text-white' }
          return (
            <div data-testid="page-admin" className="space-y-6">
              {testCount > 0 && (
                <label className={`flex items-center gap-2 text-xs w-fit px-3 py-1.5 rounded-lg border ${dashIncludeTest ? 'border-amber-700 bg-amber-950/40 text-amber-200' : 'border-gray-800 text-gray-400'}`}>
                  <input type="checkbox" checked={dashIncludeTest} onChange={e => setDashIncludeTest(e.target.checked)} className="accent-orange-500" />
                  Include test accounts ({testCount}){dashIncludeTest ? ': numbers below include them' : ''}
                </label>
              )}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                {[
                  { label: 'Paying gyms', value: paying, cls: 'text-green-400' },
                  { label: 'On trial', value: trials, cls: 'text-blue-400' },
                  { label: 'Billable members', value: members, cls: 'text-white' },
                  { label: 'Actions waiting', value: actions.length, cls: actions.length ? 'text-orange-400' : 'text-gray-500' },
                ].map(k => (
                  <div key={k.label} className="bg-gray-900 rounded-2xl p-4 border border-gray-800">
                    <p className="text-xs text-gray-500 uppercase tracking-wider mb-1">{k.label}</p>
                    <p className={`text-3xl font-bold ${k.cls}`}>{k.value}</p>
                  </div>
                ))}
              </div>

              {usage.length > 0 && (() => {
                // Summary of the Companies list below: work in the last 7 days (today included) or not
                const thisWeek = usage.filter(u => u.lastWorkDays != null && u.lastWorkDays <= 6).length
                return (
                  <p data-testid="admin-activity-summary" className="text-xs text-gray-400 -mt-3">
                    Companies {usage.length} · Active this week {activity ? thisWeek : '…'} · Quiet {activity ? usage.length - thisWeek : '…'} · Billable members {members}
                  </p>
                )
              })()}

              <div>
                <h2 className="text-sm font-medium text-gray-400 uppercase tracking-wider mb-3">Actions</h2>
                {actions.length === 0 ? (
                  <div className="bg-gray-900 rounded-2xl p-6 text-center text-sm text-gray-500 border border-gray-800">Nothing needs you right now.</div>
                ) : (
                  <div className="space-y-2">
                    {actions.map((a, i) => (
                      <button key={i} type="button" data-testid={`admin-action-${a.kind}`}
                        onClick={() => a.kind === 'deactivate' ? handleToggleActive(a.usage.company.id, true) : openCompany(a.usage.company.id)}
                        className={`w-full text-left rounded-2xl border px-4 py-3 flex items-center gap-3 ${toneCls[a.tone]}`}>
                        <span className={`w-2.5 h-2.5 rounded-full shrink-0 ${HEALTH_STYLE[a.usage.health].dot}`} title={HEALTH_STYLE[a.usage.health].label} />
                        <span className="flex-1 min-w-0">
                          <span className="block text-sm font-medium text-white truncate">{a.usage.company.name}{a.usage.company.is_test && <span className="ml-1.5 text-[9px] font-semibold tracking-wider text-gray-300 bg-gray-700 px-1 py-0.5 rounded align-middle">TEST</span>}</span>
                          <span className="block text-xs text-gray-400">{a.reason}</span>
                        </span>
                        <span className={`shrink-0 text-xs font-semibold px-2.5 py-1.5 rounded-lg ${actionCls[a.tone]}`}>{a.action}</span>
                      </button>
                    ))}
                  </div>
                )}
              </div>

              <div>
                <h2 className="text-sm font-medium text-gray-400 uppercase tracking-wider mb-3">Running costs this month</h2>
                {!costs ? (
                  <div className="bg-gray-900 rounded-2xl p-4 border border-gray-800 text-sm text-gray-500">{costsError || 'Loading costs…'}</div>
                ) : (
                  <div className="grid sm:grid-cols-2 gap-3">
                    <div className={`bg-gray-900 rounded-2xl border border-gray-800 ${aiBreakdownOpen ? 'sm:col-span-2' : ''}`}>
                      <button type="button" aria-expanded={aiBreakdownOpen} disabled={!costs.aiReady || aiTotal.calls === 0}
                        onClick={() => setAiBreakdownOpen(o => !o)}
                        className="w-full text-left p-4 rounded-2xl">
                        <span className="flex items-center justify-between">
                          <span className="text-xs text-gray-500 uppercase tracking-wider">AI</span>
                          {costs.aiReady && aiTotal.calls > 0 && <span className="text-xs text-orange-400">{aiBreakdownOpen ? 'Hide ▴' : 'By gym and member ▾'}</span>}
                        </span>
                        {!costs.aiReady ? (
                          <span className="block text-sm text-amber-300 mt-1">Not recording yet: run the SQL in db/2026-10-25-ai-usage.md</span>
                        ) : (
                          <>
                            <span className="block mt-1"><span className="text-2xl font-bold text-white">{inr(aiTotal.usd)}</span> <span className="text-xs text-gray-500">{aiTotal.calls} uses · ${aiTotal.usd.toFixed(2)} · last month {inr(aiLastUsd)}</span></span>
                            <span className="block text-xs text-gray-500 mt-1">
                              {Object.entries(aiByFeature).length === 0 ? 'No AI use yet this month.' : Object.entries(aiByFeature)
                                .sort((a, b) => b[1].usd - a[1].usd)
                                .map(([f, v]) => `${AI_FEATURES[f] || f} ${inr(v.usd)} (${v.calls})`).join(' · ')}
                            </span>
                          </>
                        )}
                      </button>
                      {aiBreakdownOpen && (
                        <div className="border-t border-gray-800 divide-y divide-gray-800">
                          {Object.entries(aiThis).sort((a, b) => b[1].usd - a[1].usd).map(([gymId, g]) => {
                            const gym = companies.find(c => c.id === gymId)
                            const open = aiOpenGym === gymId
                            const members = Object.entries(aiByGymMember[gymId] || {}).sort((a, b) => b[1].usd - a[1].usd)
                            return (
                              <div key={gymId}>
                                <button type="button" aria-expanded={open} onClick={() => setAiOpenGym(open ? null : gymId)}
                                  className="w-full text-left px-4 py-2.5 flex items-center gap-3 hover:bg-gray-800/50">
                                  <span className="text-gray-500 text-xs w-3" aria-hidden="true">{open ? '▾' : '▸'}</span>
                                  <span className="flex-1 min-w-0 text-sm text-white truncate">
                                    {gym?.name || 'Unknown gym'}
                                    {gym?.is_test && <span className="ml-1.5 text-[9px] font-semibold tracking-wider text-gray-300 bg-gray-700 px-1 py-0.5 rounded align-middle">TEST</span>}
                                  </span>
                                  <span className="text-sm font-semibold text-white shrink-0">{inr(g.usd)}</span>
                                  <span className="text-xs text-gray-500 shrink-0 w-14 text-right">{g.calls} use{g.calls === 1 ? '' : 's'}</span>
                                </button>
                                {open && (
                                  <div className="pb-2">
                                    {members.map(([memberId, m]) => {
                                      const who = memberId ? clients.find(c => c.id === memberId)?.full_name || 'Removed member' : 'Member not recorded'
                                      return (
                                        <div key={memberId || 'none'} className="pl-10 pr-4 py-1.5 flex items-center gap-3">
                                          <span className="flex-1 min-w-0">
                                            <span className={`block text-xs truncate ${memberId ? 'text-gray-200' : 'text-gray-500 italic'}`}>{who}</span>
                                            <span className="block text-[11px] text-gray-500">
                                              {Object.entries(m.features).map(([f, n]) => `${AI_FEATURES[f] || f} ${n}`).join(' · ')}
                                            </span>
                                          </span>
                                          <span className="text-xs text-white shrink-0">{inr(m.usd)}</span>
                                          <span className="text-[11px] text-gray-500 shrink-0 w-14 text-right">{m.calls} use{m.calls === 1 ? '' : 's'}</span>
                                        </div>
                                      )
                                    })}
                                    {members.some(([id]) => !id) && (
                                      <p className="pl-10 pr-4 pt-1 text-[11px] text-gray-500">&quot;Member not recorded&quot; = AI use before the member column was added (db/2026-10-26-ai-usage-client.md).</p>
                                    )}
                                  </div>
                                )}
                              </div>
                            )
                          })}
                        </div>
                      )}
                    </div>
                    <div className="bg-gray-900 rounded-2xl p-4 border border-gray-800">
                      <p className="text-xs text-gray-500 uppercase tracking-wider">Data stored (estimate)</p>
                      <p className="mt-1"><span className="text-2xl font-bold text-white">≈ {mb(storageBytes)}</span> <span className="text-xs text-gray-500">of 8 GB included in the Supabase plan</span></p>
                      <p className="text-xs text-gray-500 mt-1">₹0 extra per gym until the 8 GB is used. No files are stored yet (logos are links).</p>
                    </div>
                  </div>
                )}
              </div>

              <div>
                <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 mb-3">
                  <h2 className="text-sm font-medium text-gray-400 uppercase tracking-wider">Companies</h2>
                  <p className="text-[11px] text-gray-500">
                    <span className="text-green-400">●</span> work in 3 days · <span className="text-amber-400">●</span> 4–10 days · <span className="text-red-400">●</span> over 10 days
                  </p>
                  <div className="w-full flex items-center gap-1 text-[11px]" role="group" aria-label="Sort companies">
                    <span className="text-gray-500 mr-1">Sort:</span>
                    {([['attention', 'Needs attention'], ['name', 'Name']] as const).map(([k, label]) => (
                      <button key={k} type="button" data-testid={`admin-sort-${k}`} onClick={() => setCompanySort(k)}
                        className={`px-2 py-0.5 rounded-md border ${companySort === k ? 'border-orange-600 bg-orange-950/40 text-orange-200' : 'border-gray-800 text-gray-400'}`}>
                        {label}
                      </button>
                    ))}
                  </div>
                </div>
                {membersLoadError && (
                  <div data-testid="admin-members-error" className="mb-2 rounded-xl border border-red-800 bg-red-950/20 px-3 py-2 text-xs text-red-200">
                    Members couldn&apos;t load, so the Active, Archived and Billable numbers below are not right. Refresh the page to try again.
                  </div>
                )}
                {activityError && (
                  <div data-testid="admin-activity-error" className="mb-2 flex items-center justify-between gap-3 rounded-xl border border-amber-800 bg-amber-950/20 px-3 py-2 text-xs text-amber-200">
                    <span>Activity couldn&apos;t load.{membersLoadError ? '' : ' Members and plans below are still right.'}</span>
                    <button type="button" onClick={loadActivity} className="shrink-0 rounded-lg bg-amber-500 px-2.5 py-1 font-semibold text-gray-950">Retry</button>
                  </div>
                )}
                {usage.length === 0 ? (
                  <div className="bg-gray-900 rounded-2xl p-6 text-center text-sm text-gray-500 border border-gray-800">No real companies yet.</div>
                ) : (
                  <div className="bg-gray-900 rounded-2xl border border-gray-800 divide-y divide-gray-800">
                    {(companySort === 'name' ? [...usage].sort((a, b) => a.company.name.localeCompare(b.company.name)) : sortUsage(usage)).map(u => {
                      const co = companies.find(c => c.id === u.company.id) || (u.company as Company)
                      const dojo = isDojo(co.business_type)
                      const typeTag = isSoloDojo(co) ? 'Master' : isCoachCompany(co) ? 'Coach' : dojo ? 'Dojo' : 'Gym'
                      const h = HEALTH_STYLE[u.health]
                      // A company with no staff, classes or sessions has no row: all zero
                      const counts: CompanyCounts | undefined = activity ? (activity.counts[u.company.id] ?? {
                        classes7: 0, classesPrev7: 0, marks7: 0, sessions7: 0, sessionsPrev7: 0, gradings30: null, certificates30: null, payments30: null, paymentsWithRef30: 0, staff: 0, lastStaffLogin: null,
                      }) : undefined
                      const loadingActivity = !activity && !activityError
                      const plan = !u.company.is_active ? 'Inactive'
                        : u.daysLeft == null ? (u.status === 'trial' ? 'Trial' : 'Paid')
                        : u.daysLeft <= 0 ? `${u.status === 'trial' ? 'Trial' : 'Paid'} · ended`
                        : `${u.status === 'trial' ? 'Trial' : 'Paid'} · ${u.daysLeft}d left`
                      const archived = clients.filter(c => c.company_id === u.company.id && c.archived_at).length
                      const held = heldIds ? clients.filter(c => c.company_id === u.company.id && !c.archived_at && heldIds.has(c.id)).length : 0
                      const daysAgo = (iso: string | null) => {
                        if (!iso) return 'never'
                        const mid = (t: number) => { const x = new Date(t); x.setHours(0, 0, 0, 0); return x.getTime() }
                        const d = Math.max(0, Math.round((mid(Date.now()) - mid(new Date(iso).getTime())) / 86400000))
                        return d === 0 ? 'today' : d === 1 ? '1 day ago' : `${d} days ago`
                      }
                      return (
                        <button key={u.company.id} type="button" data-testid="admin-activity-card" onClick={() => openCompany(u.company.id)}
                          className="w-full text-left px-4 py-3 flex items-start gap-3 hover:bg-gray-800/50">
                          <span className={`mt-1.5 w-2.5 h-2.5 rounded-full shrink-0 ${loadingActivity ? 'bg-gray-600 animate-pulse' : h.dot}`} />
                          <span className="flex-1 min-w-0">
                            <span className="flex items-baseline justify-between gap-2">
                              <span className="text-sm font-medium text-white min-w-0 break-words">
                                {u.company.name}
                                {u.company.is_test && <span className="ml-1.5 text-[9px] font-semibold tracking-wider text-gray-300 bg-gray-700 px-1 py-0.5 rounded align-middle">TEST</span>}
                                <span className="ml-1.5 text-[9px] font-semibold tracking-wider text-gray-400 bg-gray-800 border border-gray-700 px-1 py-0.5 rounded align-middle">{typeTag.toUpperCase()}</span>
                              </span>
                              <span className={`text-[11px] shrink-0 ${u.daysLeft != null && u.daysLeft <= 0 ? 'text-red-400' : u.status === 'trial' ? 'text-blue-300' : 'text-gray-400'}`}>{plan}</span>
                            </span>
                            <span data-testid="admin-activity-flag" className={`block text-xs mt-0.5 ${loadingActivity ? 'text-gray-500' : h.text}`}>
                              {loadingActivity ? 'Checking activity…' : `● ${flagLabel(u.lastWorkDays)}`}
                            </span>
                            {/* Members: billable = active + on hold; archived is not billed */}
                            <span data-testid="admin-billable" className="block text-xs text-gray-400 mt-0.5">
                              Active {u.members - held}{heldIds ? ` · On hold ${held}` : ''} · Archived {archived} · <span className="text-white font-semibold">Billable {billable(u.members - held, held)}</span>
                              {u.company.client_limit ? <span className="text-gray-500"> / {u.company.client_limit}</span> : ''}
                              {!dojo && u.pt ? ` · ${u.pt} PT` : ''}
                              <span className="text-gray-500"> · +{u.membersAdded30} in 30 days{u.renewals30 ? ` · ${u.renewals30} renewed` : ''}</span>
                            </span>
                            {/* Usage: dojos count roll calls and gradings, gyms / coaches sessions and plans */}
                            <span data-testid="admin-usage" className="block text-xs text-gray-400 mt-0.5">
                              {loadingActivity ? <span className="inline-block h-3 w-48 max-w-full rounded bg-gray-800 animate-pulse align-middle" />
                                : !counts ? `Plans ${planRows ? u.plans30 : '…'} (30 days)`
                                : dojo ? <>
                                    Classes this week <span className="text-white font-semibold">{trend(counts.classes7, counts.classesPrev7)}</span> · {counts.marks7} present marks
                                    {(counts.gradings30 != null || counts.certificates30 != null) && (
                                      <span className="text-gray-500"> · {[
                                        counts.gradings30 != null ? `Gradings ${counts.gradings30}` : '',
                                        counts.certificates30 != null ? `Certificates ${counts.certificates30}` : '',
                                      ].filter(Boolean).join(' · ')} (30 days)</span>
                                    )}
                                  </>
                                : <>
                                    Sessions this week <span className="text-white font-semibold">{trend(counts.sessions7, counts.sessionsPrev7)}</span> · Plans {planRows ? u.plans30 : '…'} (30 days)
                                  </>}
                            </span>
                            {counts?.payments30 != null && (
                              <span data-testid="admin-payments" className="block text-xs text-gray-400 mt-0.5">
                                Payments (30 days): <span className="text-white font-semibold">{counts.payments30}</span> · with reference: {counts.paymentsWithRef30}
                              </span>
                            )}
                            {counts && (
                              <span data-testid="admin-staff" className="block text-xs text-gray-500 mt-0.5">
                                {counts.staff} staff · last staff login {!counts.lastStaffLogin && !activity?.signInsComplete ? 'unknown' : daysAgo(counts.lastStaffLogin)}
                                {u.lastLoginDays != null && <> · anyone {u.lastLoginDays === 0 ? 'today' : `${u.lastLoginDays}d ago`}</>}
                              </span>
                            )}
                            {costs && (
                              <span className="block text-[11px] text-gray-500 mt-0.5">
                                {costs.aiReady ? <>AI {inr(aiThis[u.company.id]?.usd || 0)} this month ({aiThis[u.company.id]?.calls || 0})</> : 'AI not recording yet'}
                                {' · '}data ≈ {mb(costs.storage[u.company.id]?.bytes || 0)}
                              </span>
                            )}
                          </span>
                        </button>
                      )
                    })}
                  </div>
                )}
                <p className="text-[11px] text-gray-500 mt-2">
                  Activity = members added, memberships recorded, plans assigned, sessions logged, roll calls, grading results, certificates, fee payments and leads, by the gym&apos;s staff (not super admin). This week = today and the 6 days before; arrows compare with the 7 days before that.
                  {testCount > 0 ? (dashIncludeTest ? ` Including ${testCount} test ${testCount === 1 ? 'company' : 'companies'}.` : ` ${testCount} test ${testCount === 1 ? 'company is' : 'companies are'} left out.`) : ' Mark test companies in their edit panel to leave them out.'}
                  {planLoadError ? ` ${planLoadError}.` : ''}
                </p>
                {inactive.length > 0 && (
                  <p data-testid="admin-inactive-companies" className="text-[11px] text-gray-500 mt-1">
                    Inactive, not shown: {inactive.map((c, i) => (
                      <span key={c.id}>{i > 0 && ', '}<button type="button" onClick={() => openCompany(c.id)} className="text-gray-400 underline">{c.name}</button></span>
                    ))}
                  </p>
                )}
              </div>
            </div>
          )
        })()}

        {/* COMPANIES TAB */}
        {activeTab === 'companies' && (
          <div>
            <div className="flex justify-between items-center mb-4">
              <h2 className="text-sm font-medium text-gray-400 uppercase tracking-wider">Companies</h2>
              <button onClick={() => setShowForm(!showForm)}
                className="bg-orange-500 hover:bg-orange-400 text-white text-sm px-4 py-2 rounded-xl transition font-medium">
                + Add Company
              </button>
            </div>

            {showForm && (
              <div className="bg-gray-900 rounded-2xl p-6 mb-6 space-y-4 border border-gray-800">
                <h3 className="font-semibold text-white">New Company</h3>
                {/* Copy setup from (12 Dec): standards are test accounts, listed first */}
                <div data-testid="copy-from-new">
                  <label className="text-xs text-gray-500 mb-1.5 block uppercase tracking-wider" htmlFor="new-copy-from">Copy setup from <span className="normal-case text-gray-600">— optional: a standard (test account) or a company set up the same way</span></label>
                  <select id="new-copy-from" value={newCopyFrom} onChange={e => pickNewCopyFrom(e.target.value)} data-testid="new-copy-from"
                    className="w-full bg-gray-800 text-white rounded-xl px-4 py-3 outline-none focus:ring-2 focus:ring-orange-500 border border-gray-700 text-sm">
                    <option value="">Don&apos;t copy — start from the defaults</option>
                    {copySources(companies).map(c => <option key={c.id} value={c.id}>{c.is_test ? 'TEST · ' : ''}{c.name}</option>)}
                  </select>
                  {newCopySource && (
                    <p className="text-xs text-sky-300 mt-1.5" data-testid="new-copy-summary">
                      Type, country and currencies below are filled from {newCopySource.name}. On Create it also copies the limits, every switch and the client app setup
                      {newCopyPlan === null ? '…' : relatedText(newCopyPlan) ? `, plus ${relatedText(newCopyPlan)}.` : '.'} Never copied: name, logins, logo, banner, UPI ID, branches, students.
                    </p>
                  )}
                </div>
                <input type="text" placeholder="Company name"
                  value={newCompany.name}
                  onChange={(e) => {
                    setNewCompany({ ...newCompany, name: e.target.value, ...(newCompany.slugEdited ? {} : { slug: slugFromName(e.target.value) }) })
                    if (!newCompany.slugEdited) setNewSlugError('')
                  }}
                  className="w-full bg-gray-800 text-white rounded-xl px-4 py-3 outline-none focus:ring-2 focus:ring-orange-500 border border-gray-700 text-sm" />
                <div>
                  <label className="text-xs text-gray-500 mb-1.5 block uppercase tracking-wider">Owner&apos;s name <span className="normal-case text-gray-600">— shown big at the top of their dashboard, e.g. &quot;Anand Rao&quot;</span></label>
                  <input type="text" placeholder="e.g. Anand Rao" data-testid="new-company-owner-name"
                    value={newCompany.ownerName}
                    onChange={(e) => setNewCompany({ ...newCompany, ownerName: e.target.value })}
                    className="w-full bg-gray-800 text-white rounded-xl px-4 py-3 outline-none focus:ring-2 focus:ring-orange-500 border border-gray-700 text-sm" />
                </div>
                <div>
                  <label className="text-xs text-gray-500 mb-1.5 block uppercase tracking-wider">Slug <span className="normal-case text-gray-600">— short name in the login link, filled from the company name</span></label>
                  <input type="text" placeholder="e.g. syedfitness" autoCapitalize="none" autoCorrect="off" spellCheck={false}
                    value={newCompany.slug}
                    onChange={(e) => {
                      const slug = cleanSlugInput(e.target.value)
                      // Cleared: go back to following the company name
                      setNewCompany({ ...newCompany, slug, slugEdited: slug !== '' })
                      setNewSlugError('')
                    }}
                    className={`w-full bg-gray-800 text-white rounded-xl px-4 py-3 outline-none focus:ring-2 focus:ring-orange-500 border text-sm ${newSlugError || (newCompany.slug && slugProblem(newCompany.slug)) ? 'border-red-500' : 'border-gray-700'}`} />
                  <p className="text-xs text-gray-500 mt-1.5">Gym address: <span className="text-gray-300">{gymAddress(newCompany.slug)}</span> · also {loginLinkPreview(newCompany.slug)}</p>
                  {(newSlugError || (newCompany.slug && slugProblem(newCompany.slug))) && (
                    <p className="text-xs text-red-400 mt-1">{newSlugError || slugProblem(newCompany.slug)}</p>
                  )}
                </div>
                <div>
                  <label className="text-xs text-gray-500 mb-1.5 block uppercase tracking-wider">Company type <span className="normal-case text-gray-600">— an individual coach has no coach or partner logins (a dojo: managers allowed)</span></label>
                  <select value={newCompany.company_type} required
                    onChange={(e) => setNewCompany({ ...newCompany, company_type: companyType({ company_type: e.target.value }) })}
                    className="w-full bg-gray-800 text-white rounded-xl px-4 py-3 outline-none focus:ring-2 focus:ring-orange-500 border border-gray-700 text-sm">
                    {COMPANY_TYPES.map(t => <option key={t.value} value={t.value}>{t.label}</option>)}
                  </select>
                </div>
                <div>
                  <label className="text-xs text-gray-500 mb-1.5 block uppercase tracking-wider">Business type <span className="normal-case text-gray-600">— kind of training: wording, login banner, AI plans</span></label>
                  <select value={newCompany.business_type} required
                    onChange={(e) => setNewCompany({ ...newCompany, business_type: businessType(e.target.value) })}
                    className="w-full bg-gray-800 text-white rounded-xl px-4 py-3 outline-none focus:ring-2 focus:ring-orange-500 border border-gray-700 text-sm">
                    {BUSINESS_TYPES.map(t => <option key={t.value} value={t.value}>{t.label}</option>)}
                  </select>
                  <p className="text-xs text-gray-500 mt-1">Martial arts: Students instead of Members, parent details, fee reminders go to the parent.</p>
                  {isSoloDojo(newCompany) && (
                    <p className="text-xs text-sky-300 mt-1" data-testid="solo-dojo-note">Individual coach + Martial arts = an individual master: managers allowed (up to the partner limit); senseis only with Sensei logins below.</p>
                  )}
                  {isSoloDojo(newCompany) && senseiColumn && (
                    <div className="mt-2">
                      <SwitchRow label="Sensei logins" testId="new-sensei-logins"
                        help={newCompany.sensei_logins_enabled ? 'The master can add senseis (same rights as a dojo\'s senseis).' : 'Works alone: no Senseis section, no sensei logins.'}
                        on={newCompany.sensei_logins_enabled} onText="ALLOWED" offText="WORKS ALONE"
                        onClick={() => setNewCompany({ ...newCompany, sensei_logins_enabled: !newCompany.sensei_logins_enabled })} />
                    </div>
                  )}
                </div>
                {ownerWordColumn && (
                  <div>
                    <label className="text-xs text-gray-500 mb-1.5 block uppercase tracking-wider" htmlFor="new-owner-word">Owner is called <span className="normal-case text-gray-600">— shown in their header, e.g. “DSSKA · {newCompany.owner_word.trim() || defaultOwnerWord(newCompany)}”</span></label>
                    <input id="new-owner-word" type="text" maxLength={20} placeholder={defaultOwnerWord(newCompany)} value={newCompany.owner_word}
                      onChange={e => setNewCompany({ ...newCompany, owner_word: e.target.value })} data-testid="new-owner-word"
                      className="w-full bg-gray-800 text-white rounded-xl px-4 py-3 outline-none focus:ring-2 focus:ring-orange-500 border border-gray-700 text-sm placeholder-gray-600" />
                    <p className="text-xs text-gray-500 mt-1">Empty = {defaultOwnerWord(newCompany)}. Examples: Master, Sensei, Grand Master, Head Coach.</p>
                  </div>
                )}
                <div>
                  <label className="text-xs text-gray-500 mb-1.5 block uppercase tracking-wider">Home country <span className="normal-case text-gray-600">— date format, phone code and how clients log in</span></label>
                  <select value={newCompany.country}
                    onChange={(e) => {
                      const country = normalizeCountry(e.target.value)
                      const currency = currencyForCountry(country)
                      // Changing the country pre-fills the base currency (can be changed below)
                      setNewCompany({ ...newCompany, country, currency, login_phone_country: country, allowed_currencies: withBase(newCompany.allowed_currencies.filter(c => c !== newCompany.currency), currency) })
                    }}
                    className="w-full bg-gray-800 text-white rounded-xl px-4 py-3 outline-none focus:ring-2 focus:ring-orange-500 border border-gray-700 text-sm">
                    {COUNTRIES.map(c => <option key={c.code} value={c.code}>{c.label}</option>)}
                  </select>
                </div>
                <CurrencySettings
                  base={newCompany.currency}
                  multi={newCompany.multi_country_enabled}
                  allowed={newCompany.allowed_currencies}
                  ready={companies.some(c => 'allowed_currencies' in c)}
                  onChange={v => setNewCompany({ ...newCompany, ...v })} />
                <div>
                  <label className="text-xs text-gray-500 mb-1.5 block uppercase tracking-wider">Admin Login <span className="normal-case text-gray-600">— email or phone (with its country code), this becomes the login credential</span></label>
                  <div className="flex gap-2">
                    {!newCompany.email.includes('@') && (
                      <CountryCodePicker value={newCompany.login_phone_country}
                        onChange={c => setNewCompany({ ...newCompany, login_phone_country: c })}
                        className="rounded-xl focus:ring-orange-500 py-3" />
                    )}
                    <input type="text" placeholder="Email or phone number"
                      value={newCompany.email}
                      onChange={(e) => setNewCompany({ ...newCompany, email: e.target.value })}
                      className="w-full min-w-0 bg-gray-800 text-white rounded-xl px-4 py-3 outline-none focus:ring-2 focus:ring-orange-500 border border-gray-700 text-sm" />
                  </div>
                </div>
                <div>
                  <label className="text-xs text-gray-500 mb-1.5 block uppercase tracking-wider">Contact Phone <span className="normal-case text-gray-600">— for records only, not a login</span></label>
                  <input type="tel" placeholder="10-digit phone (optional)"
                    value={newCompany.phone}
                    onChange={(e) => setNewCompany({ ...newCompany, phone: e.target.value })}
                    className="w-full bg-gray-800 text-white rounded-xl px-4 py-3 outline-none focus:ring-2 focus:ring-orange-500 border border-gray-700 text-sm" />
                </div>
<div className="grid grid-cols-2 gap-3">
  <div>
    <label className="text-xs text-gray-500 mb-1.5 block uppercase tracking-wider">Trial Start</label>
    <input type="date"
      value={newCompany.trial_start}
      onChange={(e) => setNewCompany({ ...newCompany, trial_start: e.target.value })}
      className="w-full bg-gray-800 text-white rounded-xl px-4 py-3 outline-none focus:ring-2 focus:ring-orange-500 border border-gray-700 text-sm" />
  </div>
  <div>
    <label className="text-xs text-gray-500 mb-1.5 block uppercase tracking-wider">Trial End</label>
    <input type="date"
      value={newCompany.trial_end}
      onChange={(e) => setNewCompany({ ...newCompany, trial_end: e.target.value })}
      className="w-full bg-gray-800 text-white rounded-xl px-4 py-3 outline-none focus:ring-2 focus:ring-orange-500 border border-gray-700 text-sm" />
  </div>
</div>

                <input type="password" placeholder="Admin password"
                  value={newCompany.adminPassword}
                  onChange={(e) => setNewCompany({ ...newCompany, adminPassword: e.target.value })}
                  className="w-full bg-gray-800 text-white rounded-xl px-4 py-3 outline-none focus:ring-2 focus:ring-orange-500 border border-gray-700 text-sm" />
                {message && (
                  <div className="bg-green-950 border border-green-800 rounded-xl px-4 py-3">
                    <p className="text-green-400 text-sm">{message}</p>
                  </div>
                )}
                <button onClick={handleCreateCompany} disabled={saving}
                  className="w-full bg-orange-500 hover:bg-orange-400 text-white font-semibold py-3 rounded-xl transition disabled:opacity-50 text-sm">
                  {saving ? 'Creating...' : 'Create Company'}
                </button>
              </div>
            )}

            {loading ? (
              <p className="text-gray-500 text-sm">Loading...</p>
            ) : companies.length === 0 ? (
              <div className="bg-gray-900 rounded-2xl p-10 text-center text-gray-500 border border-gray-800">
                No companies yet. Add your first one!
              </div>
            ) : (
              <div className="space-y-2">
                {/* Plans strip + filters (13 Dec). Only once the plans SQL ran (catalogue loaded) */}
                {catalogue && (() => {
                  const live = companies.filter(c => c.is_active && !c.is_test)
                  let total = 0
                  for (const c of live) {
                    const row = openPlanRows.find(r => r.company_id === c.id)
                    const plan = row ? catalogue.find(p => p.id === row.plan_id) : null
                    total += monthlyPricePaise(plan, row) ?? 0
                  }
                  const founding = catalogue.filter(p => !p.archived_at && p.founder_slots != null)
                  const sel = 'bg-gray-800 text-white rounded-lg px-2 py-1.5 border border-gray-700 text-xs'
                  return (
                    <div className="bg-gray-900 border border-gray-800 rounded-2xl px-4 py-3 space-y-2" data-testid="plans-strip">
                      <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-gray-400">
                        <span><span className="text-white font-semibold">{live.length}</span> active</span>
                        <span>Monthly total <span className="text-white font-semibold" data-testid="plans-monthly-total">{formatPaise(total)}</span></span>
                        {founding.map(p => <span key={p.id}>{p.name} founding: <span className="text-white">{founderSpotsLeft(p, openPlanRows)} of {p.founder_slots}</span> left</span>)}
                        <Link href="/admin/plans" className="text-orange-300 hover:text-orange-200 ml-auto" data-testid="link-plans">Plans →</Link>
                      </div>
                      <div className="flex flex-wrap gap-2 items-center">
                        <select aria-label="Filter by plan" value={listFilter.plan} onChange={e => setListFilter({ ...listFilter, plan: e.target.value })} className={sel}>
                          <option value="">All plans</option>
                          {catalogue.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
                        </select>
                        <select aria-label="Filter by business type" value={listFilter.type} onChange={e => setListFilter({ ...listFilter, type: e.target.value })} className={sel}>
                          <option value="">All types</option>
                          {BUSINESS_TYPES.map(t => <option key={t.value} value={t.value}>{t.label}</option>)}
                        </select>
                        <label className="text-xs text-gray-400 flex items-center gap-1.5"><input type="checkbox" checked={listFilter.custom} onChange={e => setListFilter({ ...listFilter, custom: e.target.checked })} className="accent-orange-500" /> Custom only</label>
                        <label className="text-xs text-gray-400 flex items-center gap-1.5"><input type="checkbox" checked={listFilter.trial} onChange={e => setListFilter({ ...listFilter, trial: e.target.checked })} className="accent-orange-500" /> Trial</label>
                      </div>
                    </div>
                  )
                })()}
                {companies.filter(c => {
                  const row = openPlanRows.find(r => r.company_id === c.id)
                  const plan = row && catalogue ? catalogue.find(p => p.id === row.plan_id) ?? null : null
                  if (listFilter.plan && row?.plan_id !== listFilter.plan) return false
                  if (listFilter.type && businessType(c.business_type) !== listFilter.type) return false
                  if (listFilter.trial && !c.is_trial) return false
                  if (listFilter.custom && !(plan?.is_custom || customDiffs(c, plan, row ?? null).length > 0)) return false
                  return true
                }).map((company) => (
                  <div key={company.id} id={`company-${company.id}`} className="scroll-mt-4 bg-gray-900 rounded-2xl border border-gray-800 hover:border-gray-700 transition overflow-hidden">
                    {/* Company Row */}
                    <div className="px-4 sm:px-5 py-4 flex flex-col sm:flex-row sm:justify-between sm:items-center gap-3">
                      <div className="flex items-start gap-3 min-w-0">
                        <div className="w-9 h-9 shrink-0 bg-gray-800 rounded-xl flex items-center justify-center border border-gray-700">
                          <span className="text-orange-500 font-bold text-sm">{company.name[0]}</span>
                        </div>
                        <div className="min-w-0">
                          <p className="font-medium text-white text-sm">
                            {company.name}
                            {company.is_test && <span className="ml-2 align-middle text-[10px] font-semibold tracking-wider text-gray-300 bg-gray-700 px-1.5 py-0.5 rounded">TEST</span>}
                            <span className={`ml-2 align-middle text-[10px] font-semibold tracking-wider px-1.5 py-0.5 rounded ${isCoachCompany(company) ? 'text-sky-300 bg-sky-950 border border-sky-900' : 'text-gray-400 bg-gray-800 border border-gray-700'}`}>{companyTypeLabel(company).toUpperCase()} · {businessTypeLabel(company.business_type).toUpperCase()}</span>
                            {catalogue && (() => {
                              const row = openPlanRows.find(r => r.company_id === company.id) ?? null
                              const plan = row ? catalogue.find(p => p.id === row.plan_id) ?? null : null
                              const chip = planChip(plan, row, customDiffs(company, plan, row).length)
                              const price = monthlyPricePaise(plan, row)
                              return (
                                <span data-testid="company-plan-chip" className={`ml-2 align-middle text-[10px] font-semibold tracking-wider px-1.5 py-0.5 rounded border ${chip.tone === 'custom' ? 'text-amber-300 bg-amber-950/60 border-amber-900' : chip.tone === 'none' ? 'text-gray-500 bg-gray-800 border-gray-700' : 'text-green-300 bg-green-950/60 border-green-900'}`}>
                                  {chip.text.toUpperCase()}{price != null ? ` · ${formatPaise(price)}` : ''}
                                </span>
                              )
                            })()}
                            {(isDojo(company.business_type) || branchCounts[company.id] > 0) && (
                              <span className="ml-2 align-middle text-[10px] font-semibold tracking-wider px-1.5 py-0.5 rounded text-orange-300 bg-orange-950/60 border border-orange-900">
                                {branchCounts[company.id] || 0} BRANCH{(branchCounts[company.id] || 0) === 1 ? '' : 'ES'}
                              </span>
                            )}
                          </p>
                          <p className="text-sm text-gray-400 mt-0.5 break-all">{company.email}</p>
                          {company.phone && (
                            <p className="text-xs text-gray-500 mt-0.5">{company.phone}</p>
                          )}
                          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 mt-0.5">
                            <span className={`text-xs whitespace-nowrap ${company.is_active ? 'text-green-400' : 'text-red-400'}`}>
                              {company.is_active ? '● Active' : '● Inactive'}
                            </span>
                            <span className="text-xs text-gray-400 whitespace-nowrap" data-testid="company-students">· {clients.filter(c => c.company_id === company.id && !c.archived_at).length}/{company.client_limit ?? '—'} students</span>
                            {company.trial_end && (
                              <span className="text-xs whitespace-nowrap" style={{
                                color: (daysUntil(company.trial_end) ?? 0) < 0 ? '#f87171' : '#34d399'
                              }}>
                                · {(daysUntil(company.trial_end) ?? 0) < 0
                                  ? company.is_trial ? 'Trial expired' : 'Subscription expired'
                                  : company.is_trial
                                    ? `Trial ends ${formatDate(company.trial_end, normalizeCountry(company.country), 'medium')}`
                                    : `Subscription until ${formatDate(company.trial_end, normalizeCountry(company.country), 'medium')}`}
                              </span>
                            )}
                          </div>
                        </div>
                      </div>
                      <div className="flex flex-wrap items-center gap-3 shrink-0 pl-12 sm:pl-0">
                        <p className="text-xs text-gray-600 whitespace-nowrap mr-auto sm:mr-0">Added {formatDate(company.created_at, normalizeCountry(company.country), 'medium')}</p>
                        <button
                          onClick={() => setEditingCompany(editingCompany?.id === company.id ? null : { ...company })}
                          className="text-xs text-orange-500 hover:text-orange-400 border border-orange-900 hover:border-orange-500 px-3 py-1.5 rounded-lg transition">
                          {editingCompany?.id === company.id ? 'Close' : 'Edit'}
                        </button>
                        <button type="button" data-testid={`company-active-${company.id}`}
                          onClick={() => handleToggleActive(company.id, company.is_active)}
                          className={`text-xs px-3 py-1.5 rounded-lg border transition ${company.is_active ? 'text-gray-400 border-gray-700 hover:border-red-500 hover:text-red-400' : 'text-green-400 border-green-900 hover:border-green-500'}`}>
                          {company.is_active ? 'Deactivate' : 'Activate'}
                        </button>
                        <button
                          onClick={() => handleDeleteCompany(company.id, company.name)}
                          className="text-xs text-gray-600 hover:text-red-400 transition">
                          Delete
                        </button>
                      </div>
                    </div>

                    {/* Edit Panel */}
                    {editingCompany?.id === company.id && (
                      <div className="border-t border-gray-800 px-5 py-5 space-y-4">
                        {/* Tabs (13 Dec): Overview · Identity · Plan · Features · Limits · Setup. Save Changes is under every tab */}
                        <div className="flex gap-1 overflow-x-auto -mx-1 px-1 pb-1" role="tablist" data-testid="edit-tabs">
                          {EDIT_TABS.map(t => (
                            <button key={t.key} type="button" role="tab" aria-selected={editTab === t.key} data-testid={`edit-tab-${t.key}`}
                              onClick={() => setEditTab(t.key)}
                              className={`shrink-0 text-xs px-3 py-1.5 rounded-lg font-medium transition ${editTab === t.key ? 'bg-white text-gray-900' : 'text-gray-400 hover:bg-gray-800 hover:text-white'}`}>
                              {t.label}
                            </button>
                          ))}
                        </div>
                        {editTab === 'overview' && (
                          <PlanOverview company={editingCompany} catalogue={catalogue} openRows={openPlanRows}
                            used={clients.filter(c => c.company_id === editingCompany.id && !c.archived_at).length}
                            managersUsed={companyPartners.filter(p => !p.archived_at).length}
                            senseisUsed={!isCoachCompany(editingCompany) || isSoloDojo(editingCompany) ? companyCoachCount : null}
                            renewal={editingCompany.trial_end ? `${editingCompany.is_trial ? 'Trial ends' : 'Paid until'} ${formatDate(editingCompany.trial_end, normalizeCountry(editingCompany.country), 'medium')}` : null}
                            onOpenPlan={() => setEditTab('plan')}
                            onApplied={(patch, row) => handlePlanApplied(editingCompany.id, patch, row)} onToast={showToast} />
                        )}
                        {editTab === 'plan' && (
                          <PlanBilling key={`${editingCompany.id}:${openPlanRows.find(r => r.company_id === editingCompany.id)?.id ?? ''}`}
                            company={editingCompany} catalogue={catalogue} openRows={openPlanRows}
                            onApplied={(patch, row) => handlePlanApplied(editingCompany.id, patch, row)} onToast={showToast} />
                        )}
                        {editTab === 'setup' && <>
                        {/* Copy setup from (12 Dec, lib/company-setup.ts): shows what changes, saves straight away on Copy */}
                        <div className="bg-gray-800/50 border border-gray-800 rounded-xl px-4 py-3" data-testid="copy-from-edit">
                          <label className="text-xs text-gray-500 mb-1.5 block uppercase tracking-wider" htmlFor="edit-copy-from">Copy setup from <span className="normal-case text-gray-600">— saves straight away</span></label>
                          <select id="edit-copy-from" value={editCopyFrom} onChange={e => pickEditCopyFrom(e.target.value)} data-testid="edit-copy-from"
                            className="w-full bg-gray-800 text-white rounded-xl px-4 py-2.5 outline-none focus:ring-2 focus:ring-orange-500 border border-gray-700 text-sm">
                            <option value="">Pick a standard or another company…</option>
                            {copySources(companies, editingCompany.id).map(c => <option key={c.id} value={c.id}>{c.is_test ? 'TEST · ' : ''}{c.name}</option>)}
                          </select>
                          {editCopySource && (
                            <div className="mt-2.5 space-y-2" data-testid="edit-copy-preview">
                              {editCopyChanges.length === 0 ? (
                                <p className="text-xs text-gray-400">Settings already match {editCopySource.name}.</p>
                              ) : (
                                <>
                                  <p className="text-xs text-gray-400">{editCopyChanges.length} setting{editCopyChanges.length === 1 ? '' : 's'} change:</p>
                                  <ul className="text-xs space-y-0.5 max-h-56 overflow-y-auto">
                                    {editCopyChanges.map(c => (
                                      <li key={c.key} className="flex justify-between gap-3" data-testid="edit-copy-change">
                                        <span className="text-gray-300">{c.label}</span>
                                        <span className="shrink-0"><span className="text-gray-500">{c.from}</span> <span className="text-gray-600">→</span> <span className="text-white">{c.to}</span></span>
                                      </li>
                                    ))}
                                  </ul>
                                </>
                              )}
                              {editCopyPlan === null ? (
                                <p className="text-xs text-gray-500">Checking belts, activities and messages…</p>
                              ) : (
                                <>
                                  {relatedText(editCopyPlan) && <p className="text-xs text-sky-300">Also adds {relatedText(editCopyPlan)}.</p>}
                                  {[editCopyPlan.beltsSkipped && `Belts: ${editingCompany.name} ${editCopyPlan.beltsSkipped}.`, editCopyPlan.templateSkipped && `Absence message: ${editingCompany.name} ${editCopyPlan.templateSkipped}.`]
                                    .filter(Boolean).map(t => <p key={t as string} className="text-xs text-gray-500">{t}</p>)}
                                </>
                              )}
                              <p className="text-[11px] text-gray-600">Never copied: name, contact, slug, logo, banner, UPI ID, notes, trial, test account, logins, branches, students. Nothing is deleted.</p>
                              <div className="flex gap-2">
                                <button type="button" onClick={handleCopySetup} data-testid="edit-copy-go"
                                  disabled={copyingSetup || editCopyPlan === null || (editCopyChanges.length === 0 && !relatedText(editCopyPlan))}
                                  className="text-xs bg-orange-500 hover:bg-orange-600 text-white font-semibold px-3 py-1.5 rounded-xl transition disabled:opacity-40">
                                  {copyingSetup ? 'Copying…' : `Copy from ${editCopySource.name}`}
                                </button>
                                <button type="button" onClick={() => pickEditCopyFrom('')} className="text-xs text-gray-400 hover:text-white px-2">Cancel</button>
                              </div>
                            </div>
                          )}
                        </div>
                        </>}{editTab === 'identity' && <>
                        <div className="grid grid-cols-2 gap-3">
                          <div>
                            <label className="text-xs text-gray-500 mb-1.5 block uppercase tracking-wider">Company Name</label>
                            <input type="text" value={editingCompany.name}
                              onChange={e => setEditingCompany({ ...editingCompany, name: e.target.value })}
                              className="w-full bg-gray-800 text-white rounded-xl px-4 py-2.5 outline-none focus:ring-2 focus:ring-orange-500 border border-gray-700 text-sm" />
                          </div>
                          <div>
                            <label className="text-xs text-gray-500 mb-1.5 block uppercase tracking-wider">Email</label>
                            <input type="email" value={editingCompany.email}
                              onChange={e => setEditingCompany({ ...editingCompany, email: e.target.value })}
                              className="w-full bg-gray-800 text-white rounded-xl px-4 py-2.5 outline-none focus:ring-2 focus:ring-orange-500 border border-gray-700 text-sm" />
                          </div>
                        </div>

                        <div>
                          <label className="text-xs text-gray-500 mb-1.5 block uppercase tracking-wider">Phone</label>
                          <input type="tel" value={editingCompany.phone || ''}
                            onChange={e => setEditingCompany({ ...editingCompany, phone: e.target.value })}
                            className="w-full bg-gray-800 text-white rounded-xl px-4 py-2.5 outline-none focus:ring-2 focus:ring-orange-500 border border-gray-700 text-sm" />
                        </div>

                        {(() => {
                          const slug = editingCompany.slug || ''
                          const savedSlug = company.slug || ''
                          const slugError = editSlugError || ((slug || savedSlug) ? slugProblem(slug) : '')
                          return (
                            <div>
                              <label className="text-xs text-gray-500 mb-1.5 block uppercase tracking-wider">Slug <span className="normal-case text-gray-600">— short name in the login link</span></label>
                              <input type="text" placeholder="e.g. syedfitness" autoCapitalize="none" autoCorrect="off" spellCheck={false}
                                value={slug}
                                onChange={e => { setEditingCompany({ ...editingCompany, slug: cleanSlugInput(e.target.value) }); setEditSlugError('') }}
                                className={`w-full bg-gray-800 text-white rounded-xl px-4 py-2.5 outline-none focus:ring-2 focus:ring-orange-500 border text-sm ${slugError ? 'border-red-500' : 'border-gray-700'}`} />
                              <p className="text-xs text-gray-500 mt-1.5">Gym address: <span className="text-gray-300">{gymAddress(slug)}</span> · also {loginLinkPreview(slug)}</p>
                              {slugError && <p className="text-xs text-red-400 mt-1">{slugError}</p>}
                              {savedSlug && slug !== savedSlug && (
                                <p className="text-xs text-amber-400 mt-1">⚠ Changing the slug breaks the old address ({gymAddress(savedSlug)}) and login link: members and installed apps on it stop working. Send the company the new address.</p>
                              )}
                              {!savedSlug && !slug && (
                                <p className="text-xs text-gray-600 mt-1">No slug yet, so this company has no branded login link.</p>
                              )}
                            </div>
                          )
                        })()}

                        {/* UPI ID: added to the dojo fee reminder (lib/guardian.ts feeReminder) */}
                        <div>
                          <label className="text-xs text-gray-500 mb-1.5 block uppercase tracking-wider">UPI ID <span className="normal-case text-gray-600">— shown in fee reminders to parents</span></label>
                          <input type="text" placeholder="e.g. demodojo@okicici" autoCapitalize="none" autoCorrect="off" spellCheck={false}
                            value={editingCompany.upi_id || ''}
                            disabled={!('upi_id' in editingCompany)}
                            onChange={e => setEditingCompany({ ...editingCompany, upi_id: cleanUpiId(e.target.value) })}
                            className={`w-full bg-gray-800 text-white rounded-xl px-4 py-2.5 outline-none focus:ring-2 focus:ring-orange-500 border text-sm disabled:opacity-50 ${upiProblem(editingCompany.upi_id) ? 'border-red-500' : 'border-gray-700'}`} />
                          {!('upi_id' in editingCompany)
                            ? <p className="text-xs text-gray-600 mt-1">Run db/2026-11-07-upi-id.md first.</p>
                            : upiProblem(editingCompany.upi_id)
                            ? <p className="text-xs text-red-400 mt-1">{upiProblem(editingCompany.upi_id)}</p>
                            : <p className="text-xs text-gray-500 mt-1">Empty = the reminder has no UPI lines.</p>}
                        </div>

                        {/* Logo + banner, with a preview of the phone login */}
                        <div>
                          <label className="text-xs text-gray-500 mb-1.5 block uppercase tracking-wider">Logo & banner <span className="normal-case text-gray-600">— how the login looks on a phone</span></label>
                          <div className="rounded-2xl overflow-hidden border border-gray-700 max-w-sm bg-gray-950">
                            {bannerShowsBranding(editingCompany) ? (
                              <img src={editingCompany.banner_url!} alt="" className="w-full h-auto block" />
                            ) : (
                            <div className="relative h-40 bg-gray-900"
                              style={{ backgroundImage: `url('${bannerFor(editingCompany)}')`, backgroundSize: 'cover', backgroundPosition: 'center' }}>
                              <div className="absolute inset-0 bg-gradient-to-t from-gray-950 via-black/60 to-black/30" />
                              <div className="relative z-10 h-full flex flex-col justify-end px-4 pb-3 text-white">
                                {editingCompany.logo_url
                                  ? <img src={editingCompany.logo_url} alt="" className="h-10 max-w-[60%] object-contain self-start mb-2" />
                                  : <div className="w-10 h-10 bg-orange-500 rounded-xl flex items-center justify-center font-bold mb-2">{(editingCompany.name?.trim()[0] || 'C').toUpperCase()}</div>}
                                <p className="text-lg font-bold leading-tight">{editingCompany.name || 'Company name'}</p>
                                <p className="text-xs text-gray-300">{taglineFor(editingCompany)}</p>
                              </div>
                            </div>
                            )}
                            <div className="px-4 py-2 text-[11px] text-gray-500">Sign in to your account…</div>
                          </div>

                          <div className="grid grid-cols-2 gap-3 mt-3 max-w-sm">
                            {(['logo', 'banner'] as const).map(kind => {
                              const has = kind === 'logo' ? !!editingCompany.logo_url : !!editingCompany.banner_url
                              const busy = brandingBusy === kind
                              return (
                                <div key={kind} className="space-y-1.5">
                                  <button type="button" disabled={!!brandingBusy}
                                    onClick={() => (kind === 'logo' ? logoInput : bannerInput).current?.click()}
                                    className="w-full bg-gray-800 hover:bg-gray-700 border border-gray-700 text-white text-sm rounded-xl px-3 py-2.5 transition disabled:opacity-50">
                                    {busy ? 'Uploading…' : `${has ? 'Change' : 'Upload'} ${kind}`}
                                  </button>
                                  {has && (
                                    <button type="button" disabled={!!brandingBusy} onClick={() => handleBrandingRemove(kind)}
                                      className="w-full text-xs text-gray-500 hover:text-red-400 transition disabled:opacity-50">
                                      {kind === 'logo' ? 'Remove logo' : 'Use the stock photo'}
                                    </button>
                                  )}
                                </div>
                              )
                            })}
                          </div>
                          <input ref={logoInput} type="file" accept="image/png,image/jpeg,image/webp" className="hidden"
                            onChange={e => { handleBrandingFile('logo', e.target.files?.[0]); e.target.value = '' }} />
                          <input ref={bannerInput} type="file" accept="image/png,image/jpeg,image/webp" className="hidden"
                            onChange={e => { handleBrandingFile('banner', e.target.files?.[0]); e.target.value = '' }} />
                          <label className={`flex items-start gap-2.5 mt-3 max-w-sm text-sm ${'banner_has_branding' in editingCompany && editingCompany.banner_url ? 'text-gray-300 cursor-pointer' : 'text-gray-600'}`}>
                            <input type="checkbox" className="mt-0.5 accent-orange-500"
                              checked={!!editingCompany.banner_has_branding}
                              disabled={!('banner_has_branding' in editingCompany) || !editingCompany.banner_url || !!brandingBusy}
                              onChange={e => handleBannerBrandingToggle(e.target.checked)} />
                            <span>
                              Banner already shows the name and logo
                              <span className="block text-xs text-gray-600">
                                {!('banner_has_branding' in editingCompany)
                                  ? 'Available after db/2026-10-31-banner-branding.md runs in Supabase (Mumbai).'
                                  : !editingCompany.banner_url
                                    ? 'Upload a banner first.'
                                    : 'The login then shows the banner whole, without the name, tagline and logo on top.'}
                              </span>
                            </span>
                          </label>
                          <label data-testid="logo-dark-toggle" className={`flex items-start gap-2.5 mt-3 max-w-sm text-sm ${'logo_needs_dark_bg' in editingCompany && editingCompany.logo_url ? 'text-gray-300 cursor-pointer' : 'text-gray-600'}`}>
                            <input type="checkbox" className="mt-0.5 accent-orange-500"
                              checked={!!editingCompany.logo_needs_dark_bg}
                              disabled={!('logo_needs_dark_bg' in editingCompany) || !editingCompany.logo_url || !!brandingBusy}
                              onChange={e => handleLogoDarkToggle(e.target.checked)} />
                            <span>
                              Logo needs dark background
                              <span className="block text-xs text-gray-600">
                                {!('logo_needs_dark_bg' in editingCompany)
                                  ? 'Available after supabase/migrations/20261217120000_coach_profiles.sql runs.'
                                  : !editingCompany.logo_url
                                    ? 'Upload a logo first.'
                                    : 'For a white logo: progress reports and coach pages show it on a dark rounded strip.'}
                              </span>
                            </span>
                          </label>
                          {editingCompany.logo_url && editingCompany.logo_needs_dark_bg && (
                            <div className="mt-2 inline-flex items-center bg-gray-900 rounded-xl px-3 py-1.5 border border-gray-700">
                              <img src={editingCompany.logo_url} alt="" className="h-8 max-w-[160px] object-contain" />
                            </div>
                          )}
                          {brandingError && <p className="text-xs text-red-400 mt-2">{brandingError}</p>}
                          <p className="text-xs text-gray-600 mt-2">
                            Logo: a square PNG with a transparent background looks best. Banner: a wide (landscape) photo; the middle shows on phones.
                            Both save straight away{editingCompany.banner_url ? '' : '. No banner yet, so a stock photo for the business type shows'}.
                          </p>
                        </div>

                        <div>
                          <label className="text-xs text-gray-500 mb-1.5 block uppercase tracking-wider">Company type</label>
                          <select value={companyType(editingCompany)} disabled={!('company_type' in editingCompany)}
                            onChange={e => setEditingCompany({ ...editingCompany, company_type: companyType({ company_type: e.target.value }) })}
                            className="w-full bg-gray-800 text-white rounded-xl px-4 py-2.5 outline-none focus:ring-2 focus:ring-orange-500 border border-gray-700 text-sm disabled:opacity-40">
                            {COMPANY_TYPES.map(t => <option key={t.value} value={t.value}>{t.label}</option>)}
                          </select>
                          {!('company_type' in editingCompany) && (
                            <p className="text-xs text-gray-600 mt-1">Needs the company_type SQL first (db/2026-10-30-company-type.md)</p>
                          )}
                          {isCoachCompany(editingCompany) && !isSoloDojo(editingCompany) && (
                            <p className="text-xs text-amber-400 mt-1">Individual coach: coach / partner screens are hidden and no new ones can be added. Existing logins are kept, not deleted{companyCoachCount + activePartnerCount > 0 ? ` (${companyCoachCount} coach, ${activePartnerCount} partner active now: turn coaches off or remove partners if they shouldn't log in)` : ''}.</p>
                          )}
                          {isSoloDojo(editingCompany) && (
                            <p className="text-xs text-amber-400 mt-1" data-testid="solo-dojo-note">Individual master (dojo): managers are allowed up to the partner limit; senseis only with Sensei logins on.{!editingCompany.sensei_logins_enabled && companyCoachCount > 0 ? ` ${companyCoachCount} sensei login${companyCoachCount === 1 ? ' is' : 's are'} still on: kept, not deleted; turn them off if they shouldn't log in.` : ''}</p>
                          )}
                          {isSoloDojo(editingCompany) && 'sensei_logins_enabled' in editingCompany && (
                            <div className="mt-2">
                              <SwitchRow label="Sensei logins" testId="edit-sensei-logins"
                                help={editingCompany.sensei_logins_enabled ? 'The master can add senseis (same rights as a dojo\'s senseis). Saved with Save Changes.' : 'Works alone: no Senseis section, no sensei logins. Saved with Save Changes.'}
                                on={!!editingCompany.sensei_logins_enabled} onText="ALLOWED" offText="WORKS ALONE"
                                onClick={() => setEditingCompany({ ...editingCompany, sensei_logins_enabled: !editingCompany.sensei_logins_enabled })} />
                              {editingCompany.sensei_logins_enabled && !editingCompany.client_module_enabled && (
                                <p className="text-xs text-amber-400 mt-1" data-testid="edit-sensei-training-warning">Senseis also need the Training module on (Staff tools below), else the master doesn&apos;t see the Senseis section.</p>
                              )}
                            </div>
                          )}
                        </div>

                        <div>
                          <label className="text-xs text-gray-500 mb-1.5 block uppercase tracking-wider">Business type</label>
                          <select value={businessType(editingCompany.business_type)}
                            onChange={e => setEditingCompany({ ...editingCompany, business_type: businessType(e.target.value) })}
                            className="w-full bg-gray-800 text-white rounded-xl px-4 py-2.5 outline-none focus:ring-2 focus:ring-orange-500 border border-gray-700 text-sm">
                            {BUSINESS_TYPES.map(t => <option key={t.value} value={t.value}>{t.label}</option>)}
                          </select>
                          <p className="text-xs text-gray-500 mt-1">Martial arts: Students instead of Members, parent details, fee reminders go to the parent.</p>
                        </div>

                        {/* The owner's title in their header (12 Dec; companies.owner_word, saved with Save Changes) */}
                        {'owner_word' in editingCompany && (
                          <div>
                            <label className="text-xs text-gray-500 mb-1.5 block uppercase tracking-wider" htmlFor="edit-owner-word">Owner is called</label>
                            <input id="edit-owner-word" type="text" maxLength={20} placeholder={defaultOwnerWord(editingCompany)} value={editingCompany.owner_word || ''}
                              onChange={e => setEditingCompany({ ...editingCompany, owner_word: e.target.value })} data-testid="edit-owner-word"
                              className="w-full bg-gray-800 text-white rounded-xl px-4 py-2.5 outline-none focus:ring-2 focus:ring-orange-500 border border-gray-700 text-sm placeholder-gray-600" />
                            <p className="text-xs text-gray-500 mt-1">Their header reads “{editingCompany.name || 'Gym'} · {(editingCompany.owner_word || '').trim() || defaultOwnerWord(editingCompany)}”. Empty = {defaultOwnerWord(editingCompany)}.</p>
                          </div>
                        )}

                        </>}{editTab === 'setup' && <>
                        {/* Branches (dojos, #77): super admin, pricing is per branch; saves straight away (not with Save Changes).
                            12 Dec: "Owner can add branches" + branch limit (saved with Save Changes) let the owner add their own */}
                        {isDojo(editingCompany.business_type) && (
                          <div>
                            <label className="text-xs text-gray-500 mb-1.5 block uppercase tracking-wider">Branches <span className="normal-case text-gray-600">— save straight away</span></label>
                            {'owner_branches_enabled' in editingCompany && (
                              <div className="mb-2 space-y-2">
                                <SwitchRow label="Owner can add branches" testId="edit-owner-branches"
                                  help={editingCompany.owner_branches_enabled
                                    ? 'The owner adds, renames and archives branches on Branches & batches (not managers or senseis). Saved with Save Changes.'
                                    : 'Only you add branches (pricing per branch). Saved with Save Changes.'}
                                  on={!!editingCompany.owner_branches_enabled} onText="OWNER" offText="ONLY YOU"
                                  onClick={() => setEditingCompany({ ...editingCompany, owner_branches_enabled: !editingCompany.owner_branches_enabled })} />
                                {editingCompany.owner_branches_enabled && (
                                  <div>
                                    <label className="text-xs text-gray-500 mb-1 block" htmlFor="edit-branch-limit">Branch limit (active branches; empty = no limit)</label>
                                    <input id="edit-branch-limit" data-testid="edit-branch-limit" inputMode="numeric" maxLength={2} placeholder="No limit"
                                      value={editingCompany.branch_limit ?? ''}
                                      onChange={e => {
                                        const v = parseBranchLimit(e.target.value)
                                        if (v.ok) setEditingCompany({ ...editingCompany, branch_limit: v.value })
                                      }}
                                      className="w-32 bg-gray-800 text-white rounded-xl px-4 py-2 outline-none focus:ring-2 focus:ring-orange-500 border border-gray-700 text-sm placeholder-gray-600" />
                                    <p className="text-xs text-gray-500 mt-1">Archived branches don&apos;t count. You can always add more here yourself.</p>
                                  </div>
                                )}
                              </div>
                            )}
                            <BranchesEditor companyId={editingCompany.id} onSaved={(text, kind) => { showToast(text, kind); fetchBranchCounts() }}
                              limit={editingCompany.owner_branches_enabled ? editingCompany.branch_limit ?? null : null} />
                          </div>
                        )}

                        {/* Parent form (dojos): the dojo's link and QR code, without its login (#146). Saves straight away */}
                        {isDojo(editingCompany.business_type) && (
                          <div>
                            <label className="text-xs text-gray-500 mb-1.5 block uppercase tracking-wider">Parent form <span className="normal-case text-gray-600">— saves straight away</span></label>
                            <ParentFormEditor key={editingCompany.id} companyId={editingCompany.id} company={editingCompany} onToast={text => showToast(text)} />
                          </div>
                        )}

                        {/* Belt grading (dojos): Grading switch + the belt ladder. Super admin only; saves straight away */}
                        {isDojo(editingCompany.business_type) && (
                          <div>
                            <label className="text-xs text-gray-500 mb-1.5 block uppercase tracking-wider">Belt grading <span className="normal-case text-gray-600">— save straight away</span></label>
                            <BeltsEditor companyId={editingCompany.id}
                              gradingEnabled={'grading_enabled' in editingCompany ? editingCompany.grading_enabled : undefined}
                              onGradingChange={on => {
                                setEditingCompany(c => (c && c.id === editingCompany.id ? { ...c, grading_enabled: on } : c))
                                setCompanies(cs => cs.map(c => (c.id === editingCompany.id ? { ...c, grading_enabled: on } : c)))
                              }}
                              onSaved={(text, kind) => showToast(text, kind)} />
                          </div>
                        )}

                        </>}{editTab === 'identity' && <>
                        <div>
                          <label className="text-xs text-gray-500 mb-1.5 block uppercase tracking-wider">Home country <span className="normal-case text-gray-600">— pre-fills the base currency</span></label>
                          <select value={normalizeCountry(editingCompany.country)}
                            onChange={e => {
                              const country = normalizeCountry(e.target.value)
                              const currency = currencyForCountry(country)
                              const oldBase = normalizeCurrency(editingCompany.currency || currencyForCountry(normalizeCountry(editingCompany.country)))
                              setEditingCompany({
                                ...editingCompany, country, currency,
                                ...('allowed_currencies' in editingCompany ? { allowed_currencies: withBase((editingCompany.allowed_currencies || []).filter(c => c !== oldBase), currency) } : {}),
                              })
                            }}
                            className="w-full bg-gray-800 text-white rounded-xl px-4 py-2.5 outline-none focus:ring-2 focus:ring-orange-500 border border-gray-700 text-sm">
                            {COUNTRIES.map(c => <option key={c.code} value={c.code}>{c.label}</option>)}
                          </select>
                        </div>
                        <CurrencySettings
                          compact
                          base={normalizeCurrency(editingCompany.currency || currencyForCountry(normalizeCountry(editingCompany.country)))}
                          multi={!!editingCompany.multi_country_enabled}
                          allowed={editingCompany.allowed_currencies || []}
                          ready={'allowed_currencies' in editingCompany}
                          onChange={v => setEditingCompany({
                            ...editingCompany,
                            ...('currency' in v ? { currency: v.currency } : {}),
                            ...('multi_country_enabled' in v ? { multi_country_enabled: v.multi_country_enabled } : {}),
                            ...('allowed_currencies' in v ? { allowed_currencies: v.allowed_currencies } : {}),
                          })} />

                        </>}{editTab === 'plan' && <>
                        <div className="grid grid-cols-2 gap-3">
                          <div>
                            <label className="text-xs text-gray-500 mb-1.5 block uppercase tracking-wider">Trial Start</label>
                            <input type="date" value={editingCompany.trial_start || ''}
                              onChange={e => setEditingCompany({ ...editingCompany, trial_start: e.target.value })}
                              className="w-full bg-gray-800 text-white rounded-xl px-4 py-2.5 outline-none focus:ring-2 focus:ring-orange-500 border border-gray-700 text-sm" />
                          </div>
                          <div>
                            <label className="text-xs text-gray-500 mb-1.5 block uppercase tracking-wider">Trial End</label>
                            <input type="date" value={editingCompany.trial_end || ''}
                              onChange={e => setEditingCompany({ ...editingCompany, trial_end: e.target.value })}
                              className="w-full bg-gray-800 text-white rounded-xl px-4 py-2.5 outline-none focus:ring-2 focus:ring-orange-500 border border-gray-700 text-sm" />
                          </div>
                        </div>

                        <button
                          onClick={handleRemoveTrial}
                          className="text-xs text-yellow-500 hover:text-yellow-400 border border-yellow-900 hover:border-yellow-500 px-3 py-1.5 rounded-lg transition">
                          Remove Trial (Paid Customer)
                        </button>

                        {/* CoachBoard payments (6 Dec): what this gym paid and for which period; the gym sees it read-only
                            on /company/billing. Saves straight away (not with Save Changes) */}
                        <div>
                          <label className="text-xs text-gray-500 mb-1.5 block uppercase tracking-wider">CoachBoard payments <span className="normal-case text-gray-600">— save straight away, the gym sees them</span></label>
                          <SubscriptionPaymentsEditor
                            company={editingCompany}
                            country={normalizeCountry(editingCompany.country)}
                            onCompanyChange={sub => {
                              setEditingCompany(c => (c && c.id === editingCompany.id ? { ...c, ...sub } : c))
                              setCompanies(cs => cs.map(c => (c.id === editingCompany.id ? { ...c, ...sub } : c)))
                            }}
                            onSaved={(text, kind) => showToast(text, kind)} />
                        </div>

                        </>}{editTab === 'limits' && <>
                        {(() => {
                          const row = openPlanRows.find(r => r.company_id === editingCompany.id)
                          const plan = row && catalogue ? catalogue.find(p => p.id === row.plan_id) : null
                          if (!plan || !row || plan.is_custom) return null
                          const parts = [`${plan.base_students}`, row.addon_packs && plan.addon_size ? `${row.addon_packs} × ${plan.addon_size}` : '', row.bonus_students ? `${row.bonus_students} bonus` : ''].filter(Boolean)
                          const senseiPlan = 'sensei_limit' in (plan.limits || {}) ? plan.limits.sensei_limit : undefined
                          const total = plan.base_students + row.addon_packs * (plan.addon_size ?? 0) + row.bonus_students
                          return (
                            <p className="text-xs text-gray-400 bg-gray-800/50 border border-gray-800 rounded-lg px-3 py-2" data-testid="limits-from-plan">
                              From {plan.name}: students {parts.join(' + ')} = <span className="text-white">{total}</span>
                              {'partner_limit' in (plan.limits || {}) ? <>, managers <span className="text-white">{plan.limits.partner_limit ?? 0}</span></> : ''}
                              {senseiPlan !== undefined ? <>, senseis <span className="text-white">{senseiPlan ?? 'no limit'}</span></> : ''}.
                              {' '}Change packs on the Plan tab; a different number here makes the school Custom.
                            </p>
                          )
                        })()}
                        <div className="grid grid-cols-2 gap-3">
                          <div>
                            <label className="text-xs text-gray-500 mb-1.5 block uppercase tracking-wider">Client Limit <span className="normal-case text-gray-600">(Manage)</span></label>
                            <input type="number" inputMode="numeric" min={1} value={limitInput}
                              onChange={e => setLimitInput(e.target.value)}
                              className="w-full bg-gray-800 text-white rounded-xl px-4 py-2.5 outline-none focus:ring-2 focus:ring-orange-500 border border-gray-700 text-sm" />
                          </div>
                          <div>
                            <label className="text-xs text-gray-500 mb-1.5 block uppercase tracking-wider">PT Limit <span className="normal-case text-gray-600">(Train/Bundle)</span></label>
                            <input type="number" placeholder="None"
                              inputMode="numeric" min={0} value={ptLimitInput}
                              onChange={e => setPtLimitInput(e.target.value)}
                              className="w-full bg-gray-800 text-white rounded-xl px-4 py-2.5 outline-none focus:ring-2 focus:ring-orange-500 border border-gray-700 text-sm placeholder-gray-600" />
                          </div>
                        </div>
                        {/* Sensei / coach login limit (v3): only where coach logins can exist (gyms, dojos, a solo dojo) */}
                        {'sensei_limit' in editingCompany && (!isCoachCompany(editingCompany) || isSoloDojo(editingCompany)) && (
                          <div>
                            <label className="text-xs text-gray-500 mb-1.5 block uppercase tracking-wider">Sensei limit <span className="normal-case text-gray-600">(coach / sensei logins; empty = no limit)</span></label>
                            <input type="number" placeholder="No limit" inputMode="numeric" min={0} value={senseiLimitInput} data-testid="sensei-limit-input"
                              onChange={e => setSenseiLimitInput(e.target.value)}
                              className="w-full bg-gray-800 text-white rounded-xl px-4 py-2.5 outline-none focus:ring-2 focus:ring-orange-500 border border-gray-700 text-sm placeholder-gray-600" />
                            <p className="text-xs text-gray-600 mt-1">{companyCoachCount} active now. Lowering it never turns anyone off; only adding is blocked. Saved with Save Changes.</p>
                          </div>
                        )}
                        {dojoPtLimitWarning(isDojo(editingCompany.business_type), limitInput, ptLimitInput) && (
                          <p className="text-xs text-amber-300 bg-amber-950/40 border border-amber-900 rounded-lg px-3 py-2 -mt-1" data-testid="dojo-pt-limit-warning">
                            ⚠️ {dojoPtLimitWarning(isDojo(editingCompany.business_type), limitInput, ptLimitInput)}
                          </p>
                        )}

                        </>}{editTab === 'features' && <>
                        {/* Fees and money (13 Dec, lib/features.ts): Fees off = no fees anywhere (Solo Basic); Collections = cash with
                            staff (schools), needs fees. Saved with Save Changes. A dot = differs from the plan. */}
                        {(() => {
                          const row = openPlanRows.find(r => r.company_id === editingCompany.id)
                          const plan = row && catalogue ? catalogue.find(p => p.id === row.plan_id) : null
                          const planned = plan && row ? planValues(plan, editingCompany, row.addon_packs, row.bonus_students) : {}
                          const dot = (key: 'fees_enabled' | 'collections_enabled') => key in planned && !!planned[key] !== (key === 'fees_enabled' ? editingCompany.fees_enabled !== false : !!editingCompany.collections_enabled)
                            ? ` · Custom (plan: ${planned[key] ? 'on' : 'off'})` : ''
                          const ready = 'fees_enabled' in editingCompany
                          return (
                            <SettingsCard accent="border-l-amber-500" title="Fees and money" subtitle="Collections (cash with staff). Saved with Save Changes." testId="settings-fees">
                              <div className="space-y-2 p-3">
                                {/* v3 (13 Dec): every plan includes fees, so there's no Fees switch. Shown only to turn fees back on for
                                    a company left off by an earlier test (the fees-off code stays, unused). */}
                                {ready && editingCompany.fees_enabled === false && (
                                  <SwitchRow label="Fees" testId="switch-fees"
                                    help="Fees are off for this company (left from an earlier test). Every plan includes fees: turn them back on and Save Changes."
                                    on={false}
                                    onClick={() => setEditingCompany({ ...editingCompany, fees_enabled: true })} />
                                )}
                                <SwitchRow label="Collections (cash with staff)" testId="switch-collections"
                                  help={ready ? `Schools: who collected what, cash handed over. Needs Fees on.${dot('collections_enabled')}` : 'Needs the SQL first'}
                                  on={!!editingCompany.collections_enabled} disabled={!ready || editingCompany.fees_enabled === false}
                                  onClick={() => setEditingCompany({ ...editingCompany, collections_enabled: !editingCompany.collections_enabled })} />
                              </div>
                            </SettingsCard>
                          )
                        })()}
                        {/* Settings by who they affect (25 Nov): Account, Staff tools, then Client app setup below.
                            Same columns and the same ON / OFF meaning as before; only the layout and labels changed. */}
                        <div className="border-t border-gray-800 pt-4 space-y-4">
                          <SettingsCard accent={GROUP_ACCENT.account} title="Account" subtitle="About this company on CoachBoard." testId="settings-account">
                            <div className="p-3">
                              <SwitchRow label="Test account"
                                help={'is_test' in editingCompany ? 'Leave out of the Dashboard and the Clients tab' : 'Needs one SQL line first (db/2026-10-25-company-is-test.md)'}
                                on={!!editingCompany.is_test} disabled={!('is_test' in editingCompany)} onText="TEST" offText="REAL"
                                onClass="bg-amber-950 border-amber-700 text-amber-300"
                                onClick={() => setEditingCompany({ ...editingCompany, is_test: !editingCompany.is_test })} />
                            </div>
                          </SettingsCard>
                          <SettingsCard accent={GROUP_ACCENT.staff} title="Staff tools" subtitle="What the owner, partners and coaches get." testId="settings-staff">
                            <div className="space-y-2 p-3">
                              <SwitchRow label="Training module" help="Plans, Sessions and Progress tabs for PT members. Off = memberships only, for staff and clients."
                                on={!!editingCompany.client_module_enabled} testId="switch-training-module"
                                onClick={() => setEditingCompany({ ...editingCompany, client_module_enabled: !editingCompany.client_module_enabled })} />
                              <SwitchRow label="AI plans"
                                help={'ai_plans_enabled' in editingCompany ? 'Coaches create weekly plans with AI (hand-written plans always work)' : 'Needs one SQL line first (db/2026-10-26-ai-plans-toggle.md)'}
                                on={editingCompany.ai_plans_enabled !== false} disabled={!('ai_plans_enabled' in editingCompany)}
                                onClick={() => setEditingCompany({ ...editingCompany, ai_plans_enabled: editingCompany.ai_plans_enabled === false })} />
                              <SwitchRow label="AI diet chart"
                                help={'ai_diet_enabled' in editingCompany ? 'Coaches create diet charts with AI (typed diet plans always work)' : 'Needs one SQL line first (db/2026-10-25-ai-diet-toggle.md)'}
                                on={editingCompany.ai_diet_enabled !== false} disabled={!('ai_diet_enabled' in editingCompany)}
                                onClick={() => setEditingCompany({ ...editingCompany, ai_diet_enabled: editingCompany.ai_diet_enabled === false })} />
                              <SwitchRow label="Session feedback" help="Coaches write feedback on a client's session; the client reads it."
                                on={!!editingCompany.feedback_enabled}
                                onClick={() => setEditingCompany({ ...editingCompany, feedback_enabled: !editingCompany.feedback_enabled })} />
                              <SwitchRow label="Staff photos" testId="switch-staff-photos"
                                help={'staff_photos_enabled' in editingCompany ? 'Owner, partners and coaches / senseis add their own photo; it shows in their header. Never members.' : 'Needs the SQL first (db/2026-12-07-staff-photos.md)'}
                                on={!!editingCompany.staff_photos_enabled} disabled={!('staff_photos_enabled' in editingCompany)}
                                onClick={() => setEditingCompany({ ...editingCompany, staff_photos_enabled: !editingCompany.staff_photos_enabled })} />
                              <SwitchRow label="Staff attendance" testId="switch-staff-attendance"
                                help={'staff_attendance_enabled' in editingCompany ? 'Coaches / senseis / managers check in at a branch or school with a location check; the owner sees who came, shifts, leave and school visits.' : 'Needs the SQL first (supabase/migrations/20261220100000_staff_attendance.sql)'}
                                on={!!editingCompany.staff_attendance_enabled} disabled={!('staff_attendance_enabled' in editingCompany)}
                                onClick={() => setEditingCompany({ ...editingCompany, staff_attendance_enabled: !editingCompany.staff_attendance_enabled })} />
                              {'staff_attendance_enabled' in editingCompany && editingCompany.staff_attendance_enabled && (
                                <label className="flex items-center gap-2 text-xs text-gray-400 pl-1">
                                  Late after
                                  <input type="number" min={0} max={120} data-testid="staff-grace-input"
                                    value={editingCompany.staff_late_grace_min ?? 10}
                                    onChange={e => setEditingCompany({ ...editingCompany, staff_late_grace_min: e.target.value === '' ? 0 : Number(e.target.value) })}
                                    className="w-16 bg-gray-800 border border-gray-700 rounded-lg px-2 py-1 text-white text-sm" />
                                  minutes past the shift start (counted, never deducted)
                                </label>
                              )}
                              <SwitchRow label="Membership in monthly report" testId="switch-membership-reports"
                                help={'membership_reports_enabled' in editingCompany ? 'Monthly reports show fees collected, overdue and renewals due (live, only to people who see money). Off for PT-only gyms.' : 'Needs the SQL first (supabase/migrations/20261208150000_monthly_reports.sql)'}
                                on={!!editingCompany.membership_reports_enabled} disabled={!('membership_reports_enabled' in editingCompany)}
                                onClick={() => setEditingCompany({ ...editingCompany, membership_reports_enabled: !editingCompany.membership_reports_enabled })} />
                            </div>
                          </SettingsCard>
                        </div>

                        {/* Client app setup (19 Nov, lib/clientSettings.ts): set by super admin during the gym's setup
                            consultation. /admin is super admin only (proxy.ts), so owners / partners / coaches never see it;
                            the database enforces the same switches (public.client_setting, db/2026-11-19-client-view.md). */}
                        {(() => {
                          // Martial arts (dojos, solo masters, 13 Dec): students never get a login, so there is no client app to set up
                          if (!studentLoginsOffered(editingCompany.business_type as string | null | undefined)) return (
                            <div className="border-t border-gray-800 pt-4" data-testid="client-app-none">
                              <p className="text-sm text-white font-medium">Client app</p>
                              <p className="text-xs text-gray-500 mt-0.5">Martial arts: students are added without a login, so there is no client app to set up. Students added earlier with a login keep it.</p>
                            </div>
                          )
                          const ready = 'client_settings' in editingCompany
                          const cs = getClientSettings(editingCompany)
                          return (
                            <div className="border-t border-gray-800 pt-4" data-testid="client-app-setup">
                              <p className="text-sm text-white font-medium">Client app setup</p>
                              <p className="text-xs text-gray-500 mt-0.5">
                                {ready
                                  ? 'Agreed with the gym in the setup consultation. Only you see these switches.'
                                  : 'Needs Step 1 of db/2026-11-19-client-view.md first (until then clients keep today\'s app).'}
                              </p>
                              {ready && !editingCompany.client_module_enabled && (
                                <p className="text-xs text-amber-400 mt-1">Training module is off (Staff tools): clients only see their membership, whatever is below.</p>
                              )}
                              {ready && selfTrainingProblem(cs, !!editingCompany.client_module_enabled) && (
                                <p className="text-xs text-amber-400 mt-1" data-testid="self-training-warning">{selfTrainingProblem(cs, !!editingCompany.client_module_enabled)}</p>
                              )}
                              {/* One section per kind of client (25 Nov): what that kind of client sees. Switches where the gym
                                  chooses; a fixed list for self-training and membership only. Same keys as before. */}
                              <div className="space-y-4 mt-3">
                              {CLIENT_SETTING_GROUPS.map(group => {
                                if (group.needsSelfTraining && !cs.self_training_enabled) return null
                                const groupOff = group.id !== 'app' && !cs.client_login
                                const selfOff = group.id === 'self' && !cs.self_training_enabled
                                return (
                                <SettingsCard key={group.id} testId={`client-setup-${group.id}`} accent={GROUP_ACCENT[group.id] ?? 'border-l-gray-500'}
                                  title={group.title} subtitle={group.subtitle} dim={groupOff}
                                  right={group.keys.length === 1 ? (() => {
                                    const key = group.keys[0]
                                    const on = cs[key]
                                    return (
                                      <button type="button" disabled={!ready} aria-pressed={on} aria-label={group.title}
                                        onClick={() => setEditingCompany({ ...editingCompany, client_settings: { ...cs, [key]: !on } })}
                                        className={`shrink-0 px-4 py-1.5 rounded-lg text-xs font-medium transition border disabled:opacity-40 ${on
                                          ? 'bg-green-950 border-green-700 text-green-400'
                                          : 'bg-gray-800 border-gray-700 text-gray-500'}`}>
                                        {on ? 'ON' : 'OFF'}
                                      </button>
                                    )
                                  })() : undefined}>
                                  {(group.keys.length > 1 || group.id === 'app') && (
                                    <div className="space-y-2 p-3">
                                      {group.keys.length > 1 && CLIENT_SETTING_ROWS.filter(row => group.keys.includes(row.key)).map(row => (
                                        <SwitchRow key={row.key} label={row.label} help={row.help} on={cs[row.key]} disabled={!ready}
                                          onClick={() => setEditingCompany({ ...editingCompany, client_settings: { ...cs, [row.key]: !cs[row.key] } })} />
                                      ))}
                                      {/* Company columns that belong to these clients (moved from Feature Toggles, 25 Nov) */}
                                      {group.id === 'app' && (
                                        <SwitchRow label="Notes when logging" help="Clients (PT and self-training) add a note to the workouts they log."
                                          on={!!editingCompany.session_notes_enabled} testId="switch-session-notes"
                                          onClick={() => setEditingCompany({ ...editingCompany, session_notes_enabled: !editingCompany.session_notes_enabled })} />
                                      )}
                                      {group.id === 'pt' && (
                                        <SwitchRow label="AI insights" help="They ask for AI coaching feedback on their progress (never for self-training members)."
                                          on={!!editingCompany.ai_insights_enabled} testId="switch-ai-insights"
                                          onClick={() => setEditingCompany({ ...editingCompany, ai_insights_enabled: !editingCompany.ai_insights_enabled })} />
                                      )}
                                    </div>
                                  )}
                                  {group.fixed && !selfOff && (
                                    <ul className="px-3 py-2.5 space-y-1">
                                      {group.fixed.map(line => (
                                        <li key={line} className="text-xs text-gray-400 flex gap-2"><span className="text-gray-600">·</span>{line}</li>
                                      ))}
                                    </ul>
                                  )}
                                  {selfOff && <p className="text-xs text-gray-500 px-3 py-2.5">Off: every member is PT or a regular member, as before.</p>}
                                </SettingsCard>
                                )
                              })}
                              </div>
                            </div>
                          )
                        })()}

                        </>}{editTab === 'overview' && <>
                        {/* Monthly reports for this gym (same page the owner uses, app/company/reports) */}
                        {editingCompany.client_module_enabled && (
                          <a href={`/company/reports?company=${editingCompany.id}`}
                            className="block border-t border-gray-800 pt-4 text-sm text-orange-300 hover:text-orange-200">
                            Monthly reports for {editingCompany.name} →
                          </a>
                        )}

                        {/* Active/Inactive */}
                        <div className="border-t border-gray-800 pt-4 flex justify-between items-center">
                          <div>
                            <p className="text-sm text-white">Account Status</p>
                            <p className="text-xs text-gray-500">Activate or deactivate this company</p>
                          </div>
                          <button
                            onClick={() => setEditingCompany({ ...editingCompany, is_active: !editingCompany.is_active })}
                            className={`px-4 py-1.5 rounded-lg text-xs font-medium transition border ${editingCompany.is_active
                              ? 'bg-green-950 border-green-700 text-green-400'
                              : 'bg-red-950 border-red-700 text-red-400'}`}>
                            {editingCompany.is_active ? 'Active' : 'Inactive'}
                          </button>
                        </div>

                        </>}{editTab === 'identity' && <>
                        {/* Notes */}
                        <div className="border-t border-gray-800 pt-4">
                          <label className="text-xs text-gray-500 mb-1.5 block uppercase tracking-wider">Internal Notes</label>
                          <textarea
                            placeholder="e.g. Paid via UPI on 12 Apr, 50 clients, ₹2500/month..."
                            value={editingCompany.notes || ''}
                            onChange={e => setEditingCompany({ ...editingCompany, notes: e.target.value })}
                            rows={3}
                            className="w-full bg-gray-800 text-white rounded-xl px-4 py-2.5 outline-none focus:ring-2 focus:ring-orange-500 border border-gray-700 text-sm resize-none" />
                        </div>

                        {/* Company admin login: reset password */}
                        <div className="border-t border-gray-800 pt-4">
                          <p className="text-xs text-gray-500 uppercase tracking-wider mb-3">Admin Login</p>
                          {companyAdmins.length === 0 ? (
                            <p className="text-xs text-gray-600 mb-3">No admin login found for this company.</p>
                          ) : (
                            <div className="space-y-2 mb-3">
                              {companyAdmins.map(a => (
                                <div key={a.id} className="space-y-2">
                                <div className="flex justify-between items-center gap-3 bg-gray-800 rounded-xl px-3 py-2.5">
                                  <div className="min-w-0">
                                    <p className="text-sm text-white">{a.full_name}</p>
                                    <p className="text-xs text-gray-500 break-all">{editingCompany.email}</p>
                                  </div>
                                  <div className="flex gap-2 shrink-0">
                                    <button type="button" data-testid="rename-owner" onClick={() => setRenameAdmin({ id: a.id, name: isPlaceholderOwnerName(a.full_name) ? '' : a.full_name })}
                                      className="text-xs text-gray-300 hover:text-white border border-gray-700 px-3 py-1.5 rounded-lg transition">
                                      Rename
                                    </button>
                                    <button onClick={() => { setResetTarget({ id: a.id, name: a.full_name }); setResetPasswordValue('') }}
                                      className="text-xs text-orange-400 hover:text-orange-300 border border-orange-900 px-3 py-1.5 rounded-lg shrink-0 transition">
                                      Reset password
                                    </button>
                                  </div>
                                </div>
                                {resetLoginForm(a.id)}
                                {renameAdmin?.id === a.id && (
                                  <div className="bg-gray-800/60 border border-gray-700 rounded-xl p-3 space-y-2">
                                    <p className="text-xs text-gray-400">Owner&apos;s name, shown big at the top of their dashboard as &quot;{renameAdmin.name.trim().replace(/\s+/g, ' ') || 'Anand Rao'}&quot;</p>
                                    <input type="text" placeholder="e.g. Anand Rao" autoFocus data-testid="rename-owner-input"
                                      value={renameAdmin.name}
                                      onChange={e => setRenameAdmin({ ...renameAdmin, name: e.target.value })}
                                      className="w-full bg-gray-800 text-white rounded-xl px-4 py-2.5 outline-none focus:ring-2 focus:ring-orange-500 border border-gray-700 text-sm" />
                                    <div className="flex gap-2">
                                      <button type="button" disabled={renamingAdmin || !renameAdmin.name.trim()} onClick={handleRenameAdmin}
                                        className="bg-orange-500 hover:bg-orange-600 disabled:opacity-50 text-white text-xs font-medium px-4 py-2 rounded-lg transition">
                                        {renamingAdmin ? 'Saving…' : 'Save name'}
                                      </button>
                                      <button type="button" onClick={() => setRenameAdmin(null)}
                                        className="text-xs text-gray-400 hover:text-white px-3 py-2">
                                        Cancel
                                      </button>
                                    </div>
                                  </div>
                                )}
                                </div>
                              ))}
                            </div>
                          )}
                        </div>

                        </>}{editTab === 'limits' && <>
                        {/* Partner Logins */}
                        <div className="border-t border-gray-800 pt-4">
                          <div className="flex items-center justify-between gap-2 mb-3">
                            <p className="text-xs text-gray-500 uppercase tracking-wider">Partner Logins</p>
                            <p className="text-xs text-gray-400">Partners: {activePartnerCount} of {partnerLimit}</p>
                          </div>
                          {!managersAllowed(editingCompany) && (
                            <p className="text-xs text-gray-500 mb-3">Individual coach: no partner logins. Existing ones (if any) are listed below and kept.</p>
                          )}
                          {managersAllowed(editingCompany) && (<>
                          <div className="flex items-center gap-2 mb-3">
                            <label className="text-xs text-gray-500 shrink-0">Partner limit</label>
                            <input type="number" inputMode="numeric" min={0} max={20} value={partnerLimitInput}
                              onChange={e => setPartnerLimitInput(e.target.value)}
                              className="w-20 bg-gray-800 text-white rounded-xl px-3 py-1.5 outline-none focus:ring-2 focus:ring-orange-500 border border-gray-700 text-sm" />
                            <button onClick={handleSavePartnerLimit}
                              disabled={savingPartnerLimit || partnerLimitInput === String(partnerLimit)}
                              className="text-xs bg-gray-800 hover:bg-gray-700 text-gray-300 px-3 py-1.5 rounded-xl border border-gray-700 transition disabled:opacity-40">
                              {savingPartnerLimit ? 'Saving...' : 'Save limit'}
                            </button>
                          </div>
                          {/* Shown once the SQL added companies.partner_word (supabase/migrations/20261208120000_manager_permissions.sql) */}
                          {'partner_word' in editingCompany && (
                          <div className="mb-3">
                            <div className="flex items-center gap-2">
                              <label className="text-xs text-gray-500 shrink-0" htmlFor="partner-word">Called</label>
                              <input id="partner-word" type="text" maxLength={20} placeholder={DEFAULT_PARTNER_WORD} value={partnerWordInput}
                                onChange={e => setPartnerWordInput(e.target.value)} data-testid="partner-word"
                                className="w-36 bg-gray-800 text-white rounded-xl px-3 py-1.5 outline-none focus:ring-2 focus:ring-orange-500 border border-gray-700 text-sm placeholder-gray-600" />
                              <button onClick={handleSavePartnerWord}
                                disabled={savingPartnerWord || partnerWordInput.trim() === (editingCompany.partner_word ?? '')}
                                className="text-xs bg-gray-800 hover:bg-gray-700 text-gray-300 px-3 py-1.5 rounded-xl border border-gray-700 transition disabled:opacity-40">
                                {savingPartnerWord ? 'Saving...' : 'Save'}
                              </button>
                            </div>
                            <p className="text-xs text-gray-600 mt-1">What the gym sees, e.g. Manager. Empty = Partner. The owner adds them and picks what each may do.</p>
                          </div>
                          )}
                          </>)}
                          {companyPartners.length === 0 ? (
                            <p className="text-xs text-gray-600 mb-3">No partners yet.</p>
                          ) : (
                            <div className="space-y-2 mb-3">
                              {companyPartners.map(p => (
                                <div key={p.id} className="space-y-2">
                                <div className="flex justify-between items-center bg-gray-800 rounded-xl px-3 py-2.5">
                                  <div>
                                    <p className="text-sm text-white">{p.full_name}{p.archived_at ? <span className="text-xs text-gray-500"> · Off (turned off by the owner)</span> : null}</p>
                                    <p className="text-xs text-gray-500">
                                      {/* Shows what they log in with: email for US-style logins, else phone */}
                                      {p.email && !isPhoneLogin(p.email) ? p.email : displayPhone(p.phone, editingCompany.country)}
                                      {p.email && !isPhoneLogin(p.email) && p.phone ? ` · ${displayPhone(p.phone, editingCompany.country)}` : ''}
                                    </p>
                                  </div>
                                  <div className="flex items-center gap-3 shrink-0">
                                    <button onClick={() => { setResetTarget({ id: p.id, name: p.full_name }); setResetPasswordValue('') }}
                                      className="text-xs text-orange-400 hover:text-orange-300 transition">
                                      Reset password
                                    </button>
                                    <button
                                      onClick={() => handleRemovePartner(p.id, p.full_name)}
                                      className="text-xs text-red-500 hover:text-red-400 transition">
                                      Remove
                                    </button>
                                  </div>
                                </div>
                                {resetLoginForm(p.id)}
                                </div>
                              ))}
                            </div>
                          )}
                          {managersAllowed(editingCompany) && (<>
                          {(() => {
                            const home = normalizeCountry(editingCompany.country)
                            const pc = newPartner.phone_country || home
                            const phoneBox = (extra: string, placeholder: string) => (
                              <div className={`${extra}flex gap-2 min-w-0`}>
                                <CountryCodePicker value={pc} onChange={c => setNewPartner({ ...newPartner, phone_country: c })}
                                  className="rounded-xl focus:ring-orange-500 py-2" />
                                <input type="tel" placeholder={placeholder}
                                  value={newPartner.phone}
                                  onChange={e => setNewPartner({ ...newPartner, phone: e.target.value })}
                                  className="w-full min-w-0 bg-gray-800 text-white rounded-xl px-3 py-2 outline-none focus:ring-2 focus:ring-orange-500 border border-gray-700 text-sm placeholder-gray-600" />
                              </div>
                            )
                            // Outside India: email + password, or leave the email empty for a phone login (D5)
                            return home !== 'IN' ? (
                              <div className="grid grid-cols-2 gap-2 mb-2">
                                <input type="text" placeholder="Partner name"
                                  value={newPartner.full_name}
                                  onChange={e => setNewPartner({ ...newPartner, full_name: e.target.value })}
                                  className="col-span-2 bg-gray-800 text-white rounded-xl px-3 py-2 outline-none focus:ring-2 focus:ring-orange-500 border border-gray-700 text-sm placeholder-gray-600" />
                                <input type="email" placeholder="Email (or leave empty: phone login)" autoComplete="off"
                                  value={newPartner.email}
                                  onChange={e => setNewPartner({ ...newPartner, email: e.target.value })}
                                  className="col-span-2 bg-gray-800 text-white rounded-xl px-3 py-2 outline-none focus:ring-2 focus:ring-orange-500 border border-gray-700 text-sm placeholder-gray-600" />
                                {newPartner.email.trim() && (
                                  <input type="text" placeholder="Password (min 6)" autoComplete="new-password"
                                    value={newPartner.password}
                                    onChange={e => setNewPartner({ ...newPartner, password: e.target.value })}
                                    className="col-span-2 bg-gray-800 text-white rounded-xl px-3 py-2 outline-none focus:ring-2 focus:ring-orange-500 border border-gray-700 text-sm placeholder-gray-600" />
                                )}
                                {phoneBox('col-span-2 ', newPartner.email.trim() ? 'Phone (optional)' : `Phone (${phoneHint(pc)})`)}
                              </div>
                            ) : (
                              <div className="grid grid-cols-2 gap-2 mb-2">
                                <input type="text" placeholder="Partner name"
                                  value={newPartner.full_name}
                                  onChange={e => setNewPartner({ ...newPartner, full_name: e.target.value })}
                                  className="bg-gray-800 text-white rounded-xl px-3 py-2 outline-none focus:ring-2 focus:ring-orange-500 border border-gray-700 text-sm placeholder-gray-600" />
                                {phoneBox('', `Phone (${phoneHint(pc)})`)}
                              </div>
                            )
                          })()}
                          {partnerMessage && (
                            <p className={`text-xs mb-2 ${partnerMessage.includes('Error') ? 'text-red-400' : 'text-green-400'}`}>
                              {partnerMessage}
                            </p>
                          )}
                          <button onClick={handleAddPartner} disabled={savingPartner || partnerLimitReached}
                            className="w-full bg-gray-800 hover:bg-gray-700 text-gray-300 text-sm py-2 rounded-xl border border-gray-700 transition disabled:opacity-50">
                            {savingPartner ? 'Adding...' : '+ Add Partner Login'}
                          </button>
                          {partnerLimitReached && (
                            <p className="text-xs text-amber-400 mt-1.5">Limit reached: raise the partner limit to add more</p>
                          )}
                          <p className="text-xs text-gray-600 mt-1.5">
                            {normalizeCountry(editingCompany.country) !== 'IN'
                              ? 'With an email, partners log in with it and the password you set. Without one, they log in with their phone (with the country code) and the default password is their phone number. They can change it in Settings.'
                              : 'Default password is their phone number. They can change it after first login via Settings.'}
                          </p>
                          </>)}
                        </div>

                        </>}
                        {editMessage && (
                          <p className="text-green-400 text-sm">{editMessage}</p>
                        )}
                        <button
                          onClick={handleSaveCompany}
                          disabled={savingCompany}
                          className="w-full bg-orange-500 hover:bg-orange-400 text-white font-semibold py-2.5 rounded-xl transition disabled:opacity-50 text-sm">
                          {savingCompany ? 'Saving...' : 'Save Changes'}
                        </button>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* ALL CLIENTS TAB */}
        {activeTab === 'requests' && (
          <div>
            <h2 className="text-sm font-medium text-gray-400 mb-4">Contact form requests from getcoachboard.com</h2>
            {loading ? (
              <p className="text-gray-500 text-sm">Loading...</p>
            ) : requests.length === 0 ? (
              <div className="bg-gray-900 rounded-2xl p-10 text-center text-gray-500 border border-gray-800">
                No requests yet. They appear here when someone fills the form on the home page.
              </div>
            ) : (
              <div className="space-y-3">
                {requests.map(r => (
                  <div key={r.id} className={`bg-gray-900 rounded-2xl border px-4 sm:px-5 py-4 ${r.status === 'new' ? 'border-orange-800' : 'border-gray-800'}`}>
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="min-w-0">
                        <p className="font-medium text-white text-sm">
                          {r.name}{r.business ? <span className="text-gray-400 font-normal">, {r.business}</span> : null}
                        </p>
                        <a href={`mailto:${r.email}`} className="text-sm text-orange-400 hover:underline break-all">{r.email}</a>
                        {r.phone && <p className="text-xs text-gray-500 mt-0.5">{r.phone}</p>}
                      </div>
                      <div className="flex items-center gap-3 shrink-0">
                        <p className="text-xs text-gray-600 whitespace-nowrap">{formatDate(r.created_at, 'IN', 'medium')}</p>
                        <button onClick={() => toggleRequestStatus(r)}
                          className={`text-xs px-3 py-1.5 rounded-lg border transition ${r.status === 'new'
                            ? 'text-orange-400 border-orange-900 hover:border-orange-500'
                            : 'text-gray-500 border-gray-700 hover:border-gray-500'}`}>
                          {r.status === 'new' ? 'Mark contacted' : 'Contacted ✓'}
                        </button>
                      </div>
                    </div>
                    {r.message && <p className="mt-3 text-sm text-gray-300 whitespace-pre-wrap">{r.message}</p>}
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* CLIENTS TAB — grouped by company */}
        {activeTab === 'clients' && (() => {
          if (loading) return <p className="text-gray-500 text-sm">Loading...</p>
          const q = clientSearch.trim().toLowerCase()
          const testIds = new Set(companies.filter(c => c.is_test).map(c => c.id))
          const msBy = new Map<string, AdminMembership[]>()
          for (const m of memberships) msBy.set(m.profile_id, [...(msBy.get(m.profile_id) || []), m])
          const rows = clients
            .filter(c => !c.archived_at)
            .filter(c => showTestClients || !testIds.has(c.company_id))
            .map(c => ({ c, state: membershipState(msBy.get(c.id) || []) }))
          const shown = rows
            .filter(r => clientFilter === 'all' || (clientFilter === 'pt' ? r.c.client_type === 'pt' : r.state === 'expired'))
            .filter(r => !q || r.c.full_name.toLowerCase().includes(q) || (r.c.phone || '').includes(q) || (r.c.email || '').toLowerCase().includes(q) || (r.c.company_name || '').toLowerCase().includes(q))
          const groups = companies
            .filter(co => showTestClients || !co.is_test)
            .map(co => ({ co, all: rows.filter(r => r.c.company_id === co.id), list: shown.filter(r => r.c.company_id === co.id) }))
            .filter(g => g.list.length > 0)
            .sort((a, b) => b.all.length - a.all.length)
          const stateCls = { active: 'text-green-400', expiring: 'text-amber-400', expired: 'text-red-400', none: 'text-gray-500' }
          const stateLabel = { active: 'Active', expiring: 'Expiring', expired: 'Expired', none: 'No membership' }
          const testClientCount = clients.filter(c => !c.archived_at && testIds.has(c.company_id)).length
          return (
            <div className="space-y-4">
              <div className="space-y-2">
                <input value={clientSearch} onChange={e => setClientSearch(e.target.value)} placeholder="Search name, phone, email or gym…"
                  className="w-full bg-gray-900 text-white rounded-xl px-4 py-2.5 outline-none focus:ring-2 focus:ring-orange-500 border border-gray-800 text-sm" />
                <div className="flex flex-wrap items-center gap-2">
                  {([['all', 'All'], ['pt', 'PT'], ['expired', 'Expired']] as const).map(([k, label]) => (
                    <button key={k} type="button" onClick={() => setClientFilter(k)}
                      className={`text-xs px-3 py-1.5 rounded-lg border ${clientFilter === k ? 'bg-orange-500 border-orange-500 text-white' : 'border-gray-700 text-gray-400'}`}>
                      {label}
                    </button>
                  ))}
                  {testClientCount > 0 && (
                    <label className="ml-auto flex items-center gap-2 text-xs text-gray-400">
                      <input type="checkbox" checked={showTestClients} onChange={e => setShowTestClients(e.target.checked)} className="accent-orange-500" />
                      Show test accounts ({testClientCount})
                    </label>
                  )}
                </div>
              </div>

              {groups.length === 0 ? (
                <div className="bg-gray-900 rounded-2xl p-10 text-center text-gray-500 border border-gray-800">
                  {clients.length === 0 ? 'No clients yet across any company.' : 'No clients match.'}
                </div>
              ) : groups.map(({ co, all, list }) => {
                const open = !collapsedCompanies.has(co.id) || !!q
                const pt = all.filter(r => r.c.client_type === 'pt').length
                const expired = all.filter(r => r.state === 'expired').length
                return (
                  <div key={co.id} className="bg-gray-900 rounded-2xl border border-gray-800 overflow-hidden">
                    <button type="button" aria-expanded={open}
                      onClick={() => setCollapsedCompanies(prev => { const n = new Set(prev); if (n.has(co.id)) n.delete(co.id); else n.add(co.id); return n })}
                      className="w-full text-left px-4 py-3 flex items-center gap-3 hover:bg-gray-800/50">
                      <span className="text-gray-500 text-xs w-3" aria-hidden="true">{open ? '▾' : '▸'}</span>
                      <span className="flex-1 min-w-0">
                        <span className="block text-sm font-semibold text-white truncate">
                          {co.name}
                          {co.is_test && <span className="ml-2 align-middle text-[10px] font-semibold tracking-wider text-gray-300 bg-gray-700 px-1.5 py-0.5 rounded">TEST</span>}
                        </span>
                        <span className="block text-xs text-gray-500">
                          {all.length} member{all.length === 1 ? '' : 's'}{pt ? ` · ${pt} PT` : ''}{expired ? <span className="text-red-400"> · {expired} expired</span> : null}
                          {list.length !== all.length ? ` · showing ${list.length}` : ''}
                        </span>
                      </span>
                    </button>
                    {open && (
                      <div className="divide-y divide-gray-800 border-t border-gray-800">
                        {list.map(({ c, state }) => (
                          <div key={c.id} className="px-4 py-2.5 flex items-center gap-3">
                            <div className="w-8 h-8 shrink-0 bg-gray-800 rounded-lg flex items-center justify-center border border-gray-700">
                              <span className="text-orange-500 font-bold text-xs">{c.full_name[0]}</span>
                            </div>
                            <div className="flex-1 min-w-0">
                              <p className="text-sm text-white truncate">
                                {c.full_name}
                                {c.client_type === 'pt' && <span className="ml-1.5 text-[10px] bg-purple-900/50 text-purple-400 border border-purple-800 px-1.5 py-0.5 rounded-full align-middle">PT</span>}
                              </p>
                              <p className="text-xs text-gray-500 truncate">{usernameOf(c.email) ? `Username ${usernameOf(c.email)}` : c.email && !isPhoneLogin(c.email) && shownEmail(c.email) ? c.email : displayPhone(c.phone, companies.find(co => co.id === c.company_id)?.country) || shownEmail(c.email) || (isGeneratedLogin(c.email) ? 'No login (child)' : 'No login')}</p>
                            </div>
                            <span className={`text-xs shrink-0 ${stateCls[state]}`}>● {stateLabel[state]}</span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )
              })}
              <p className="text-[11px] text-gray-500">Archived clients aren&apos;t listed. Expiring = membership ends within 7 days.</p>
            </div>
          )
        })()}
      </div>
    </div>
  )
}
// Super admin: base currency, multi-country switch and the currencies a company takes payments in
// (companies.currency / multi_country_enabled / allowed_currencies, db/2026-11-01-multi-country.md).
// The base currency's box is always ticked and locked.
function CurrencySettings({ base, multi, allowed, ready, compact, onChange }: {
  base: string
  multi: boolean
  allowed: string[]
  ready: boolean // the multi-country SQL has run
  compact?: boolean
  onChange: (v: { currency?: string; multi_country_enabled?: boolean; allowed_currencies?: string[] }) => void
}) {
  const pad = compact ? 'py-2.5' : 'py-3'
  const allowedWithBase = allowed.includes(base) ? allowed : [base, ...allowed]
  return (
    <div className="space-y-3">
      <div>
        <label className="text-xs text-gray-500 mb-1.5 block uppercase tracking-wider">Base currency <span className="normal-case text-gray-600">— the gym&apos;s own; dashboard totals start with it</span></label>
        <select value={base}
          onChange={e => onChange({ currency: e.target.value, allowed_currencies: [e.target.value, ...allowedWithBase.filter(c => c !== base && c !== e.target.value)] })}
          className={`w-full bg-gray-800 text-white rounded-xl px-4 ${pad} outline-none focus:ring-2 focus:ring-orange-500 border border-gray-700 text-sm`}>
          {CURRENCIES.map(c => <option key={c.code} value={c.code}>{c.label}</option>)}
        </select>
      </div>
      {ready ? (
        <div className="bg-gray-800/50 border border-gray-800 rounded-xl px-4 py-3 space-y-3">
          <label className="flex items-center justify-between gap-3 cursor-pointer">
            <span>
              <span className="text-sm text-white block">Multi-country clients</span>
              <span className="text-xs text-gray-500">Clients from other countries, payments in other currencies</span>
            </span>
            <input type="checkbox" checked={multi}
              onChange={e => onChange({ multi_country_enabled: e.target.checked, allowed_currencies: allowedWithBase })}
              className="w-4 h-4 accent-orange-500 shrink-0" />
          </label>
          {multi && (
            <div>
              <p className="text-xs text-gray-500 mb-2">Currencies this gym takes</p>
              <div className="grid grid-cols-2 gap-2">
                {CURRENCIES.map(c => {
                  const isBase = c.code === base
                  return (
                    <label key={c.code} className={`flex items-center gap-2 text-sm ${isBase ? 'text-gray-400' : 'text-gray-300 cursor-pointer'}`}>
                      <input type="checkbox" disabled={isBase}
                        checked={isBase || allowedWithBase.includes(c.code)}
                        onChange={e => onChange({ allowed_currencies: e.target.checked
                          ? [...allowedWithBase, c.code]
                          : allowedWithBase.filter(x => x !== c.code) })}
                        className="w-4 h-4 accent-orange-500" />
                      {c.code}{isBase ? ' (base)' : ''}
                    </label>
                  )
                })}
              </div>
            </div>
          )}
        </div>
      ) : (
        <p className="text-xs text-gray-600">Multi-country needs the SQL first (db/2026-11-01-multi-country.md)</p>
      )}
    </div>
  )
}
