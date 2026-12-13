'use client'

// The owner's Managers section (8 Dec, Gigagym; ROADMAP #125). Managers are role 'partner' logins; the gym's word for
// them comes from companies.partner_word (super admin, default "Partner"). Only the owner (company_admin) sees this.
// - Add: name + phone (India: password = phone) or email + password elsewhere (lib/phone.ts staffLogin), up to
//   companies.partner_limit (set by super admin; /api/create-user enforces it), with the switches picked up front.
// - Each manager: what they may do (lib/staff-permissions.ts PERMISSIONS, saved by /api/managers), reset password,
//   turn the login off / on. Never deleted: their history keeps their name.
// Reads its own data: the gym's partner logins (select '*', so staff_permissions is read once its column exists).
// Without the column (SQL not run yet) the switches are hidden and new managers get full access, like before.

import { useEffect, useState } from 'react'
import { supabase } from '@/lib/supabase'
import { type Country } from '@/lib/locale'
import { staffLogin, phoneHint, type PhoneCountry } from '@/lib/phone'
import { PERMISSIONS, normalizePermissions, permissionSummary, type PermissionKey } from '@/lib/staff-permissions'
import CountryCodePicker from '@/app/country-code-picker'

type Manager = {
  id: string
  full_name: string
  phone: string | null
  email: string | null
  archived_at: string | null
  staff_permissions?: Record<string, boolean> | null
}

type Props = {
  companyId: string
  country: Country | null
  partnerLimit: number
  word: string       // "Manager"
  words: string      // "Managers"
  onToast: (text: string, kind?: 'success' | 'error') => void
  fees?: boolean     // companies.fees_enabled (lib/features.ts); off = no "See money" switch (its saved value is kept)
}

const box = 'bg-gray-800 text-white rounded-lg px-3 py-2 outline-none focus:ring-2 focus:ring-white border border-gray-700 text-sm placeholder-gray-600'
// A new manager starts with everything but money (the usual reason to add one: front desk, branch manager)
const NEW_DEFAULT: Record<PermissionKey, boolean> = { money: false, members: true, leads: true, coaches: true, training: true }

function Switches({ value, onChange, disabled, fees = true }: { value: Record<PermissionKey, boolean>; onChange: (v: Record<PermissionKey, boolean>) => void; disabled?: boolean; fees?: boolean }) {
  return (
    <ul className="space-y-1">
      {PERMISSIONS.filter(p => fees || p.key !== 'money').map(p => (
        <li key={p.key}>
          <label className="flex items-start gap-3 py-1.5 cursor-pointer">
            <input type="checkbox" checked={value[p.key]} disabled={disabled} data-testid={`perm-${p.key}`}
              onChange={e => onChange({ ...value, [p.key]: e.target.checked })}
              className="mt-0.5 w-5 h-5 accent-orange-500 flex-shrink-0" />
            <span>
              <span className="block text-sm text-white">{p.label}</span>
              <span className="block text-xs text-gray-500">{p.hint}</span>
            </span>
          </label>
        </li>
      ))}
    </ul>
  )
}

export default function ManagersSection({ companyId, country, partnerLimit, word, words, onToast, fees = true }: Props) {
  const [open, setOpen] = useState(false)
  const [list, setList] = useState<Manager[] | null>(null)
  const [permsColumn, setPermsColumn] = useState(false)
  const [editing, setEditing] = useState<{ id: string; perms: Record<PermissionKey, boolean>; saving: boolean } | null>(null)
  const [reset, setReset] = useState<{ id: string; password: string; saving: boolean; error: string } | null>(null)
  const [confirmOff, setConfirmOff] = useState<string | null>(null)
  const [adding, setAdding] = useState(false)
  const [draft, setDraft] = useState<{ full_name: string; phone: string; email: string; password: string; phone_country: PhoneCountry | ''; perms: Record<PermissionKey, boolean> }>(
    { full_name: '', phone: '', email: '', password: '', phone_country: '', perms: NEW_DEFAULT })
  const [message, setMessage] = useState('')
  const [saving, setSaving] = useState(false)
  const home = country ?? 'IN'
  const lower = word.toLowerCase()

  // The gym's manager logins, and whether the staff_permissions column exists yet (then every row carries the key)
  const fetchManagers = async (): Promise<{ rows: Manager[]; column: boolean }> => {
    const { data, error } = await supabase.from('profiles').select('*').eq('company_id', companyId).eq('role', 'partner').order('full_name')
    if (error) { console.error('Managers fetch error:', error); return { rows: [], column: false } }
    const rows = (data || []) as Manager[]
    const column = rows.length ? rows.some(r => 'staff_permissions' in r)
      : await supabase.from('profiles').select('staff_permissions').limit(1).then(({ error: e }) => !e)
    return { rows, column }
  }
  const load = async () => {
    const { rows, column } = await fetchManagers()
    setList(rows)
    setPermsColumn(column)
  }
  useEffect(() => {
    let live = true
    fetchManagers().then(({ rows, column }) => { if (live) { setList(rows); setPermsColumn(column) } })
    return () => { live = false }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [companyId])

  const active = (list || []).filter(m => !m.archived_at)
  const full = active.length >= partnerLimit

  const post = async (body: object) => {
    const response = await fetch('/api/managers', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
    const result = await response.json().catch(() => ({ error: 'Network error' }))
    return !response.ok || result.error ? (result.error || `Error ${response.status}`) as string : null
  }

  const handleAdd = async () => {
    const name = draft.full_name.trim()
    if (!name) { setMessage(`Error: Enter the ${lower}'s name`); return }
    const login = staffLogin(country, { phoneCountry: draft.phone_country || home, phone: draft.phone, email: draft.email, password: draft.password })
    if ('error' in login) { setMessage('Error: ' + login.error); return }
    setSaving(true)
    setMessage('')
    const response = await fetch('/api/create-user', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: login.email, password: login.password, full_name: name, company_id: companyId, role: 'partner', phone: login.phone || null,
        ...(permsColumn ? { staff_permissions: draft.perms } : {}),
      }),
    })
    const result = await response.json().catch(() => ({ error: 'Network error' }))
    setSaving(false)
    if (result.error) { setMessage('Error: ' + result.error); return }
    setMessage(login.method === 'email'
      ? `${word} added. They log in with ${login.email} and the password you set.`
      : `${word} added. Default password = phone number.`)
    setDraft({ full_name: '', phone: '', email: '', password: '', phone_country: '', perms: NEW_DEFAULT })
    setAdding(false)
    onToast(`${word} added ✓`)
    load()
  }

  const savePerms = async () => {
    if (!editing) return
    setEditing({ ...editing, saving: true })
    const error = await post({ managerId: editing.id, permissions: editing.perms })
    if (error) { onToast("Couldn't save: " + error, 'error'); setEditing({ ...editing, saving: false }); return }
    onToast('Saved ✓')
    setEditing(null)
    load()
  }

  const setActive = async (m: Manager, on: boolean) => {
    setConfirmOff(null)
    const error = await post({ managerId: m.id, active: on })
    if (error) { onToast("Couldn't save: " + error, 'error'); return }
    onToast(on ? `${m.full_name}'s login is on ✓` : `${m.full_name}'s login is off`)
    load()
  }

  const savePassword = async () => {
    if (!reset) return
    if (reset.password.length < 6) { setReset({ ...reset, error: 'Password must be at least 6 characters' }); return }
    setReset({ ...reset, saving: true, error: '' })
    const response = await fetch('/api/reset-password', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ userId: reset.id, newPassword: reset.password }),
    })
    const result = await response.json().catch(() => ({ error: 'Network error' }))
    if (!response.ok || result.error) { setReset({ ...reset, saving: false, error: "Couldn't reset: " + (result.error || response.status) }); return }
    onToast(`Password reset ✓ Tell ${(list?.find(m => m.id === reset.id)?.full_name || word).split(' ')[0]} the new password`)
    setReset(null)
  }

  return (
    <div data-testid="managers-section" className="px-4 sm:px-8 pt-3">
      <div className="bg-gray-900 border border-gray-800 rounded-2xl p-4">
        <button type="button" onClick={() => setOpen(!open)} aria-expanded={open} className="w-full flex items-center justify-between text-left">
          <p className="text-xs text-gray-500 uppercase tracking-wider">{words} <span className="normal-case text-gray-600">({active.length} of {partnerLimit})</span></p>
          <span className={`text-gray-500 text-sm transition-transform inline-block ${open ? 'rotate-180' : ''}`}>▾</span>
        </button>
        {open && (
          <div className="mt-3">
            <p className="text-xs text-gray-500 mb-3">
              {words} use this same dashboard. Pick what each one may do. Turning a login off keeps their history; nothing is deleted.
            </p>
            {list === null ? (
              <div className="h-12 rounded-xl bg-gray-800 animate-pulse" aria-label="Loading" />
            ) : list.length === 0 ? (
              <p className="text-sm text-gray-400 mb-3">No {words.toLowerCase()} yet.</p>
            ) : (
              <ul className="space-y-2 mb-3">
                {list.map(m => {
                  const perms = normalizePermissions(m.staff_permissions)
                  const off = !!m.archived_at
                  return (
                    <li key={m.id} data-testid="manager-row" data-name={m.full_name} className="bg-gray-800 rounded-xl px-3 py-3">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <p className={`text-sm font-medium truncate ${off ? 'text-gray-500' : 'text-white'}`}>{m.full_name}{off && <span className="text-xs text-gray-500"> · Off</span>}</p>
                          <p className="text-xs text-gray-500 truncate">{m.phone || m.email || ''}</p>
                          {permsColumn && <p className="text-xs text-gray-400 mt-0.5" data-testid="manager-summary">{permissionSummary(m.staff_permissions)}</p>}
                        </div>
                        <div className="flex gap-1.5 flex-shrink-0 flex-wrap justify-end">
                          {permsColumn && !off && (
                            <button type="button" onClick={() => { setReset(null); setEditing(editing?.id === m.id ? null : { id: m.id, perms, saving: false }) }}
                              className="text-xs px-2.5 py-1.5 rounded-lg border border-gray-600 text-gray-300 hover:bg-gray-700">Access</button>
                          )}
                          {!off && (
                            <button type="button" onClick={() => { setEditing(null); setReset(reset?.id === m.id ? null : { id: m.id, password: '', saving: false, error: '' }) }}
                              className="text-xs px-2.5 py-1.5 rounded-lg border border-gray-600 text-gray-300 hover:bg-gray-700">Password</button>
                          )}
                          {off ? (
                            <button type="button" onClick={() => setActive(m, true)} disabled={full}
                              title={full ? `All ${partnerLimit} places are in use` : undefined}
                              className="text-xs px-2.5 py-1.5 rounded-lg border border-green-800 text-green-400 hover:bg-green-900/30 disabled:opacity-40">Turn on</button>
                          ) : (
                            <button type="button" onClick={() => setConfirmOff(confirmOff === m.id ? null : m.id)}
                              className="text-xs px-2.5 py-1.5 rounded-lg border border-red-900 text-red-400 hover:bg-red-900/30">Turn off</button>
                          )}
                        </div>
                      </div>
                      {confirmOff === m.id && (
                        <div className="mt-3 border-t border-gray-700 pt-3">
                          <p className="text-sm text-white">Turn off {m.full_name}&apos;s login?</p>
                          <p className="text-xs text-gray-400 mt-1">They can no longer log in. Their past work keeps their name. You can turn it on again any time.</p>
                          <div className="flex gap-2 mt-2">
                            <button type="button" onClick={() => setConfirmOff(null)} className="flex-1 text-sm py-2 rounded-lg bg-gray-700 text-white">Cancel</button>
                            <button type="button" onClick={() => setActive(m, false)} className="flex-1 text-sm py-2 rounded-lg bg-red-600 text-white font-semibold">Turn off</button>
                          </div>
                        </div>
                      )}
                      {editing?.id === m.id && (
                        <div className="mt-3 border-t border-gray-700 pt-3">
                          <Switches value={editing.perms} onChange={perms => setEditing({ ...editing, perms })} disabled={editing.saving} fees={fees} />
                          <div className="flex gap-2 mt-2">
                            <button type="button" onClick={() => setEditing(null)} className="flex-1 text-sm py-2 rounded-lg bg-gray-700 text-white">Cancel</button>
                            <button type="button" data-testid="manager-access-save" onClick={savePerms} disabled={editing.saving}
                              className="flex-1 text-sm py-2 rounded-lg bg-white text-gray-900 font-semibold disabled:opacity-50">{editing.saving ? 'Saving…' : 'Save'}</button>
                          </div>
                        </div>
                      )}
                      {reset?.id === m.id && (
                        <div className="mt-3 border-t border-gray-700 pt-3 space-y-2">
                          <input type="text" placeholder="New password (min 6)" autoComplete="new-password" value={reset.password}
                            onChange={e => setReset({ ...reset, password: e.target.value, error: '' })} className={`w-full ${box}`} />
                          {reset.error && <p className="text-xs text-red-400">{reset.error}</p>}
                          <div className="flex gap-2">
                            <button type="button" onClick={() => setReset(null)} className="flex-1 text-sm py-2 rounded-lg bg-gray-700 text-white">Cancel</button>
                            <button type="button" onClick={savePassword} disabled={reset.saving}
                              className="flex-1 text-sm py-2 rounded-lg bg-white text-gray-900 font-semibold disabled:opacity-50">{reset.saving ? 'Saving…' : 'Set password'}</button>
                          </div>
                        </div>
                      )}
                    </li>
                  )
                })}
              </ul>
            )}

            {full ? (
              <p className="text-xs text-gray-500" data-testid="managers-full">All {partnerLimit} {words.toLowerCase()} places are in use. Turn one off, or contact CoachBoard for more.</p>
            ) : !adding ? (
              <button type="button" data-testid="manager-add-open" onClick={() => { setAdding(true); setMessage('') }}
                className="w-full bg-gray-800 hover:bg-gray-700 text-gray-300 text-sm py-2 rounded-xl border border-gray-700 transition">
                + Add {lower}
              </button>
            ) : (
              <div className="bg-gray-800/60 rounded-xl p-3 space-y-2">
                <input type="text" placeholder={`${word} name`} aria-label={`${word} name`} value={draft.full_name}
                  onChange={e => setDraft({ ...draft, full_name: e.target.value })} className={`w-full ${box}`} />
                {home !== 'IN' && (
                  <>
                    <input type="email" placeholder="Email (or leave empty: phone login)" autoComplete="off" value={draft.email}
                      onChange={e => setDraft({ ...draft, email: e.target.value })} className={`w-full ${box}`} />
                    {draft.email.trim() && (
                      <input type="text" placeholder="Password (min 6)" autoComplete="new-password" value={draft.password}
                        onChange={e => setDraft({ ...draft, password: e.target.value })} className={`w-full ${box}`} />
                    )}
                  </>
                )}
                <div className="flex gap-2 min-w-0">
                  <CountryCodePicker value={draft.phone_country || home} onChange={c => setDraft({ ...draft, phone_country: c })} className="py-2" />
                  <input type="tel" aria-label="Phone"
                    placeholder={home !== 'IN' && draft.email.trim() ? 'Phone (optional)' : `Phone (${phoneHint(draft.phone_country || home)})`}
                    value={draft.phone} onChange={e => setDraft({ ...draft, phone: e.target.value })} className={`w-full min-w-0 ${box}`} />
                </div>
                {permsColumn && (
                  <div className="pt-1">
                    <p className="text-xs text-gray-500 uppercase tracking-wider mb-1">What they may do</p>
                    <Switches value={draft.perms} onChange={perms => setDraft({ ...draft, perms })} disabled={saving} fees={fees} />
                  </div>
                )}
                {message && <p className={`text-xs ${message.startsWith('Error') ? 'text-red-400' : 'text-green-400'}`}>{message}</p>}
                <div className="flex gap-2">
                  <button type="button" onClick={() => { setAdding(false); setMessage('') }} className="flex-1 text-sm py-2 rounded-lg bg-gray-700 text-white">Cancel</button>
                  <button type="button" data-testid="manager-add-save" onClick={handleAdd} disabled={saving}
                    className="flex-1 text-sm py-2 rounded-lg bg-white text-gray-900 font-semibold disabled:opacity-50">{saving ? 'Adding…' : `Add ${lower}`}</button>
                </div>
                <p className="text-xs text-gray-600">
                  {home === 'IN'
                    ? `${words} log in with their phone. Default password is their phone number.`
                    : `With an email, ${words.toLowerCase()} log in with it and the password you set. Without one, they log in with their phone (with the country code); default password is their phone number.`}
                </p>
              </div>
            )}
            {message && !adding && <p className="text-xs text-green-400 mt-2">{message}</p>}
          </div>
        )}
      </div>
    </div>
  )
}
