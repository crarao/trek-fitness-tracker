// "Copy setup from" (Super Admin, 12 Dec): copy one company's setup to another, so a new dojo / gym / individual
// master starts with the agreed switches. Standards are ordinary companies marked as test accounts (e.g.
// "Standard – Solo dojo"): edited in Companies → Edit like any other, copied from on Create company or in Edit.
//
// Copied: company type, business type, country / currencies, limits, the manager / owner words, every feature switch
// and the client app setup. Never copied: name, email, phone, slug, logo, banner, UPI ID, notes, trial dates, active,
// test account, owner login, and nothing about people or money. Belts, class activities and the absence message are
// copied by lib/company-setup-copy.ts, only ever ADDED (Rule #1: nothing is deleted or overwritten there).
// Pure rules here (no imports with side effects). Check: scripts/check-company-setup.ts

import { getClientSettings, clientSettingsToStore, CLIENT_SETTING_ROWS, type ClientSettingKey } from './clientSettings'
import { companyTypeLabel, defaultOwnerWord } from './company-type'
import { businessTypeLabel } from './labels'
import { DEFAULT_PARTNER_WORD } from './staff-permissions'

type Row = Record<string, unknown>

type FieldKind = 'bool' | 'number' | 'limit' | 'text' | 'word' | 'list' | 'companyType' | 'businessType'

// Every companies column the copy may change, in the order the change list shows them
export const SETUP_FIELDS: { key: string; label: string; kind: FieldKind }[] = [
  { key: 'company_type', label: 'Company type', kind: 'companyType' },
  { key: 'business_type', label: 'Business type', kind: 'businessType' },
  { key: 'country', label: 'Home country', kind: 'text' },
  { key: 'currency', label: 'Base currency', kind: 'text' },
  { key: 'multi_country_enabled', label: 'Multi-country', kind: 'bool' },
  { key: 'allowed_currencies', label: 'Currencies taken', kind: 'list' },
  { key: 'client_limit', label: 'Client limit', kind: 'number' },
  { key: 'pt_limit', label: 'PT limit', kind: 'limit' },
  { key: 'partner_limit', label: 'Manager (partner) limit', kind: 'number' },
  { key: 'partner_word', label: 'Manager is called', kind: 'word' },
  { key: 'owner_word', label: 'Owner is called', kind: 'word' },
  { key: 'sensei_logins_enabled', label: 'Sensei logins (solo dojo)', kind: 'bool' },
  { key: 'owner_branches_enabled', label: 'Owner can add branches', kind: 'bool' },
  { key: 'branch_limit', label: 'Branch limit', kind: 'limit' },
  { key: 'client_module_enabled', label: 'Training module', kind: 'bool' },
  { key: 'ai_plans_enabled', label: 'AI plans', kind: 'bool' },
  { key: 'ai_diet_enabled', label: 'AI diet chart', kind: 'bool' },
  { key: 'ai_insights_enabled', label: 'AI insights', kind: 'bool' },
  { key: 'feedback_enabled', label: 'Session feedback', kind: 'bool' },
  { key: 'session_notes_enabled', label: 'Notes when logging', kind: 'bool' },
  { key: 'staff_photos_enabled', label: 'Staff photos', kind: 'bool' },
  { key: 'membership_reports_enabled', label: 'Membership in monthly report', kind: 'bool' },
  { key: 'grading_enabled', label: 'Belt grading', kind: 'bool' },
  // 13 Dec (plans and tiers): copied, but never the plan, price, packs or bonus (those are company_plans rows)
  { key: 'fees_enabled', label: 'Fees', kind: 'bool' },
  { key: 'collections_enabled', label: 'Collections', kind: 'bool' },
  // v3 (13 Dec): sensei / coach login limit (null = no limit)
  { key: 'sensei_limit', label: 'Sensei limit', kind: 'limit' },
  // 20 Dec: staff attendance (switch + minutes after a shift's start before a check-in counts as Late)
  { key: 'staff_attendance_enabled', label: 'Staff attendance', kind: 'bool' },
  { key: 'staff_late_grace_min', label: 'Staff late after (min)', kind: 'number' },
]

const SKIP_ON_CREATE = new Set(['company_type', 'business_type', 'country', 'currency', 'multi_country_enabled', 'allowed_currencies', 'owner_word', 'sensei_logins_enabled'])

// The values to copy from source. Only columns both rows have (a column missing on either = its SQL hasn't run).
// client_settings is stored with every switch, the source's effective values (its stored ones over its defaults).
// forCreate: leave out what the Create form already shows (type, country, currencies, owner word), so the form wins.
export function setupFields(source: Row, target: Row, opts: { forCreate?: boolean } = {}): Row {
  const out: Row = {}
  for (const f of SETUP_FIELDS) {
    if (opts.forCreate && SKIP_ON_CREATE.has(f.key)) continue
    if (!(f.key in source) || !(f.key in target)) continue
    let v = source[f.key]
    if (f.kind === 'word') v = typeof v === 'string' && v.trim() ? v.trim().replace(/\s+/g, ' ') : null
    if (f.kind === 'bool') v = !!v
    if (f.kind === 'list') v = Array.isArray(v) ? [...v] : v
    out[f.key] = v
  }
  if ('client_settings' in source && 'client_settings' in target) {
    out.client_settings = clientSettingsToStore(getClientSettings(source as Parameters<typeof getClientSettings>[0]))
  }
  return out
}

function shown(kind: FieldKind, v: unknown, row: Row): string {
  switch (kind) {
    case 'bool': return v ? 'ON' : 'OFF'
    case 'limit': return v == null || v === '' ? 'no limit' : String(v)
    case 'number': return v == null || v === '' ? '—' : String(v)
    case 'list': return Array.isArray(v) && v.length ? v.join(', ') : '—'
    case 'companyType': return companyTypeLabel({ company_type: v as string | null })
    case 'businessType': return businessTypeLabel(v as string | null)
    case 'word': {
      const w = typeof v === 'string' ? v.trim() : ''
      return w || `default (${row.__wordDefault ?? '—'})`
    }
    default: return v == null || v === '' ? '—' : String(v)
  }
}

function same(a: unknown, b: unknown): boolean {
  if (Array.isArray(a) || Array.isArray(b)) return (Array.isArray(a) ? a.join(',') : '') === (Array.isArray(b) ? b.join(',') : '')
  const blank = (x: unknown) => x == null || (typeof x === 'string' && !x.trim())
  if (blank(a) && blank(b)) return true
  if (typeof a === 'boolean' || typeof b === 'boolean') return !!a === !!b
  const norm = (x: unknown) => String(x ?? '').trim().replace(/\s+/g, ' ')
  return norm(a) === norm(b)
}

export type SetupChange = { key: string; label: string; from: string; to: string }

// What copying `fields` onto target changes: one line per field / client app switch that differs
export function setupChanges(fields: Row, target: Row): SetupChange[] {
  const after = { ...target, ...fields }
  const out: SetupChange[] = []
  for (const f of SETUP_FIELDS) {
    if (!(f.key in fields) || same(fields[f.key], target[f.key])) continue
    const wordDefault = (r: Row) => f.key === 'owner_word' ? defaultOwnerWord(r as { company_type?: string | null; business_type?: string | null }) : DEFAULT_PARTNER_WORD
    out.push({
      key: f.key, label: f.label,
      from: shown(f.kind, target[f.key], { __wordDefault: wordDefault(target) }),
      to: shown(f.kind, fields[f.key], { __wordDefault: wordDefault(after) }),
    })
  }
  if ('client_settings' in fields) {
    const before = getClientSettings(target as Parameters<typeof getClientSettings>[0])
    const now = fields.client_settings as Record<ClientSettingKey, boolean>
    for (const r of CLIENT_SETTING_ROWS) {
      if (!!before[r.key] !== !!now[r.key]) out.push({ key: `client_settings.${r.key}`, label: `Client app: ${r.label}`, from: before[r.key] ? 'ON' : 'OFF', to: now[r.key] ? 'ON' : 'OFF' })
    }
  }
  return out
}

// The list of companies to copy from: test accounts first (the standards), then the rest, by name; never the target
export function copySources<T extends { id: string; name: string; is_test?: boolean | null }>(companies: T[], exceptId?: string | null): T[] {
  return companies.filter(c => c.id !== exceptId)
    .sort((a, b) => Number(!!b.is_test) - Number(!!a.is_test) || a.name.localeCompare(b.name))
}

// ---- Belts, activities, absence message (what lib/company-setup-copy.ts reads and adds) ----

export type RelatedPlan = {
  belts: number          // belts to add (0 when the target already has belts or the source has none)
  beltsSkipped: string   // why belts won't be copied, '' when they will or there are none
  activities: string[]   // activity names the target doesn't have yet
  template: boolean      // the absence message will be copied
  templateSkipped: string
}

// Belts only into a gym with none (a ladder is copied whole, never mixed); activities by missing name (trimmed, any
// case); the absence message only when the target has none of its own. null = that table isn't there / unreadable.
export function relatedPlan(src: { belts: number | null; activities: string[] | null; template: boolean | null },
  dst: { belts: number | null; activities: string[] | null; template: boolean | null }): RelatedPlan {
  const key = (n: string) => n.trim().toLowerCase().replace(/\s+/g, ' ')
  const have = new Set((dst.activities || []).map(key))
  const seen = new Set<string>()
  const activities = dst.activities === null ? [] : (src.activities || []).filter(n => {
    const k = key(n)
    if (have.has(k) || seen.has(k)) return false
    seen.add(k)
    return true
  })
  const srcBelts = src.belts || 0
  return {
    belts: srcBelts > 0 && dst.belts === 0 ? srcBelts : 0,
    beltsSkipped: srcBelts > 0 && (dst.belts ?? 0) > 0 ? `has ${dst.belts} belt${dst.belts === 1 ? '' : 's'} already, kept as they are` : '',
    activities,
    template: !!src.template && dst.template === false,
    templateSkipped: src.template && dst.template ? 'has its own absence message, kept' : '',
  }
}

// One line for the panel: "9 belts · 13 class activities · the absence message" ('' = nothing to add)
export function relatedText(p: RelatedPlan): string {
  return [
    p.belts ? `${p.belts} belt${p.belts === 1 ? '' : 's'}` : '',
    p.activities.length ? `${p.activities.length} class activit${p.activities.length === 1 ? 'y' : 'ies'}` : '',
    p.template ? 'the absence message' : '',
  ].filter(Boolean).join(' · ')
}
