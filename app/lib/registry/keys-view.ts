import type { BadgeColor } from '@/app/components/ui'
import type { Credential, CredentialStore, RotateMode } from './credentials'
import type { Subscription } from './subscriptions'
import { daysLeft, statusOf } from './expiry'

/* What the Keys & Credentials pages show, worked out from the registry and the recorded dates (no I/O, unit-tested). Names, links and dates only; never a secret value. */
export type Expiry = { expiresOn: string | null; source: string; checkedAt: string | null }
export type Rotation = { at: string; by: string | null; note: string | null }
export type KeyState = 'expired' | 'urgent' | 'soon' | 'ok' | 'never' | 'none'
export const KEYS_ROOT = '/admin/settings/keys'

export const STATE: Record<KeyState, { label: string; color: BadgeColor }> = {
  expired: { label: 'Expired', color: 'red' }, urgent: { label: 'Renew now', color: 'red' }, soon: { label: 'Due soon', color: 'amber' },
  ok: { label: 'In date', color: 'teal' }, never: { label: 'Never expires', color: 'teal' }, none: { label: 'No date yet', color: 'grey' },
}
export const MODE: Record<RotateMode, { label: string; color: BadgeColor; hint: string }> = {
  'old-stays': { label: 'Old key keeps working', color: 'teal', hint: 'Make the new one first. The old one works until you delete it.' },
  'old-dies': { label: 'Old key stops at once', color: 'amber', hint: 'The old key stops the moment you make a new one. Have the place where it is pasted open first.' },
  'must-match': { label: 'Change in 2 or more places', color: 'purple', hint: 'The same value has to be changed in every place, one right after the other.' },
  none: { label: 'Own steps', color: 'grey', hint: 'This one works differently. Read its steps first.' },
}
/** Changing these breaks something or is not possible, so no Renew button is offered: Railway has no key, KonfHub cannot change its keys, and after changing the other two everything saved with them is unreadable. */
const FIXED = ['railway', 'konfhub', 'email-vault', 'oauth-encryption']
export const canRenew = (c: Credential): boolean => !FIXED.includes(c.id)
export const STORE_LABEL: Record<CredentialStore, string> = { railway: 'Railway', 'github-actions': 'GitHub Actions', database: 'EventPilot (encrypted)', external: 'Another system' }

export const stateOf = (e: Expiry | undefined, now: Date): KeyState => (e?.source === 'never' && !e.expiresOn ? 'never' : statusOf(e?.expiresOn, now))
export const leftText = (expiresOn: string, now: Date): string => { const n = daysLeft(expiresOn, now); return n < 0 ? `expired ${-n} day${n === -1 ? '' : 's'} ago` : n === 0 ? 'expires today' : `${n} day${n === 1 ? '' : 's'} left` }

export const ONLY = { all: 'All', due: 'Needs renewing', none: 'No date yet', 'old-dies': 'Old key stops at once', 'must-match': '2 or more places' } as const
export type Only = keyof typeof ONLY
export const isOnly = (x: string | null): x is Only => !!x && x in ONLY
export type Filter = { q: string; group: string; module: string; only: Only }
const DUE: KeyState[] = ['expired', 'urgent', 'soon']

/** A date is missing. Not for the few that are never renewed: there is nothing to remind of. */
export const noDate = (c: Credential, dates: Record<string, Expiry>, now: Date): boolean => canRenew(c) && stateOf(dates[c.id], now) === 'none'
export function filterKeys(list: Credential[], f: Filter, dates: Record<string, Expiry>, usage: Record<string, string[]>, now: Date): Credential[] {
  const needle = f.q.trim().toLowerCase()
  return list.filter(c => (f.group === 'all' || c.group === f.group) && (f.module === 'all' || (usage[c.id] ?? []).includes(f.module))
    && (f.only === 'all' || (f.only === 'due' ? DUE.includes(stateOf(dates[c.id], now)) : f.only === 'none' ? noDate(c, dates, now) : c.mode === f.only))
    && (!needle || [c.platform, c.what, c.login, c.group, ...c.vars].join(' ').toLowerCase().includes(needle)))
}
/** The list in its groups, in the order of the registry. */
export function byGroup(list: Credential[]): { group: string; keys: Credential[] }[] {
  const out = new Map<string, Credential[]>(); for (const c of list) out.set(c.group, [...(out.get(c.group) ?? []), c])
  return [...out].map(([group, keys]) => ({ group, keys }))
}
/** Keys with an expiry date, the next one first. */
export const upcoming = (list: Credential[], dates: Record<string, Expiry>): Credential[] => list.filter(c => dates[c.id]?.expiresOn).sort((a, b) => dates[a.id].expiresOn!.localeCompare(dates[b.id].expiresOn!))

export type Item = { key: string; tone: 'red' | 'amber' | 'teal'; title: string; detail: string; href: string; cta: string }
/** What needs a person. dates = null: they could not be read, and then nothing is claimed about them. */
export function attention(list: Credential[], dates: Record<string, Expiry> | null, usage: Record<string, string[]>, subs: Subscription[], warnings: string[], now: Date): Item[] {
  const items: Item[] = []
  if (dates) {
    for (const c of upcoming(list, dates)) { const s = stateOf(dates[c.id], now); if (DUE.includes(s)) items.push({ key: c.id, tone: s === 'soon' ? 'amber' : 'red', title: `${c.platform}: ${leftText(dates[c.id].expiresOn!, now)}`, detail: `Used by ${(usage[c.id] ?? ['the whole platform']).join(', ')}.`, href: `${KEYS_ROOT}/all/${c.id}`, cta: 'Renew' }) }
  }
  const check = subs.filter(s => s.status === 'check').length
  if (check || warnings.length) items.push({ key: 'subs', tone: 'amber', title: check ? `${check} paid subscription${check === 1 ? ' needs' : 's need'} checking` : 'A payment needs checking', detail: 'Price, renewal date or payment card is not confirmed.', href: `${KEYS_ROOT}/subscriptions`, cta: 'See them' })
  const open = dates ? list.filter(c => noDate(c, dates, now)).length : 0
  if (open) items.push({ key: 'none', tone: 'teal', title: `${open} ${open === 1 ? 'key has' : 'keys have'} no expiry date yet`, detail: 'EventPilot can only remind you when it knows the date. If a key never expires, say so once.', href: `${KEYS_ROOT}/all?only=none`, cta: 'See them' })
  return items
}
