import rules from './website-code-rules.json'
import { seriesByKey, type Series } from './profiles-list'
import { scopeOf } from './scope'

/* Who may edit the code of a website in the company's own GitHub organization (the World AI Show websites). Pure part: names, rules and the words people see; website-code-store.ts does the reading.
   EventPilot has no key for GitHub itself. A key that can give access could also take over any repository, EventPilot's own included, so it lives in a small separate Worker that only knows four requests (show, give, take, changes) and
   only the one shared account. The websites of the DIFC keep their own way: github-app.ts and github-access.ts. */
export const CODE_ORG = rules.org, SHARED_ACCOUNT = rules.account, SHARED_MAIL = 'mktg-github@tresconglobal.com', PROTECTED = rules.protected

/** Names people know for the GitHub accounts, kept here once (small letters). Every other account is shown with its GitHub name. */
const PEOPLE: Record<string, { who: string; note: string }> = {
  bclohith: { who: 'Lohith', note: '' },
  tresconevents: { who: 'Company account', note: '' },
  'khalifa-branding': { who: 'Branding team', note: '' },
  [SHARED_ACCOUNT.toLowerCase()]: { who: 'Shared account of the marketing managers', note: SHARED_MAIL },
}
export const sameLogin = (a: string, b: string) => a.toLowerCase() === b.toLowerCase()
export const personOf = (login: string) => PEOPLE[login.toLowerCase()] ?? { who: login, note: '' }

/** Is this the repository of a website? The Worker decides the same again. Never EventPilot, a router or anything else the organization keeps in GitHub. */
export function isWebsiteRepo(name: string): boolean {
  const prefix = rules.repos.startsWith.find(p => name.startsWith(p)), words = prefix ? name.slice(prefix.length).split('-') : []
  return /^[a-z0-9]+(-[a-z0-9]+)*$/.test(name) && words.length > 0 && words.every(w => w && !rules.repos.never.includes(w))
}
/** The series whose websites are handled here; null for every other website. */
export function codeSeries(liveUrl: string | null | undefined): Series | null { return seriesByKey(scopeOf(liveUrl)?.host) }

export type Level = 'full' | 'edit' | 'view'
export type Show = { private: boolean; accounts: { login: string; level: Level }[]; invited: { login: string; level: Level; at: string | null; expired: boolean }[]; locked: boolean; branch: string | null; passSeen: boolean }      // branch = the one the lock protects; passSeen = the Worker could see who may pass the lock
/** The answer of the Worker, only when every part of it is understood. Anything else is "could not be read", never "no access". */
export function readShow(x: unknown): Show | null {
  const d = x as Record<string, unknown> | null, levels = ['full', 'edit', 'view'], list = (v: unknown) => (Array.isArray(v) && v.every(a => typeof a?.login === 'string' && a.login && levels.includes(a.level)) ? v as { login: string; level: Level; at?: unknown; expired?: unknown }[] : null)
  const accounts = list(d?.accounts), invited = list(d?.invited)
  if (!d || d.ok !== true || typeof d.private !== 'boolean' || typeof d.locked !== 'boolean' || !accounts?.length || !invited) return null      // somebody always owns a repository, so an empty list is not an answer
  return { private: d.private, branch: typeof d.branch === 'string' ? d.branch : null, passSeen: d.passSeen === true, locked: d.locked && d.private,      // GitHub does not apply such a lock to public code, also when it was set while the code was private
    accounts: accounts.map(({ login, level }) => ({ login, level })), invited: invited.map(i => ({ login: i.login, level: i.level, at: typeof i.at === 'string' ? i.at : null, expired: i.expired === true })) }
}

export type Changed = { id: string; at: string | null; by: string | null; count: number; files: string[] }
/** Protected files that came into the live website without an administrator, from GitHub's own record. Half an answer is no answer. */
export function readChanges(x: unknown): { head: string; complete: boolean; found: Changed[] } | null {
  const d = x as Record<string, unknown> | null, ok = (c: Record<string, unknown>) => typeof c?.id === 'string' && !!c.id && typeof c.count === 'number' && Array.isArray(c.files) && c.files.every(f => typeof f === 'string')
  if (d?.ok !== true || typeof d.head !== 'string' || !d.head || typeof d.complete !== 'boolean' || !Array.isArray(d.found) || !d.found.every(ok)) return null
  return { head: d.head, complete: d.complete, found: d.found.map(c => ({ id: c.id, at: typeof c.at === 'string' ? c.at : null, by: typeof c.by === 'string' ? c.by : null, count: c.count, files: c.files })) }
}

export type Row = { login: string; who: string; note: string; state: Level | 'invited' | 'expired' | 'none'; wanted: Level | null; shared: boolean }
const ORDER = ['full', 'edit', 'view', 'invited', 'expired', 'none']
/** One line per account: the shared account always, also when it has no access; the others with the most access first. */
export function rowsOf(s: Show): Row[] {
  const row = (login: string, state: Row['state'], wanted: Level | null = null): Row => ({ login, ...personOf(login), state, wanted, shared: sameLogin(login, SHARED_ACCOUNT) })
  const all = [...s.accounts.map(a => row(a.login, a.level)), ...s.invited.filter(i => !s.accounts.some(a => sameLogin(a.login, i.login) && a.level === i.level)).map(i => row(i.login, i.expired ? 'expired' : 'invited', i.level))]
  const mine = all.filter(r => r.shared), others = all.filter(r => !r.shared)
  return [...others.sort((a, b) => ORDER.indexOf(a.state) - ORDER.indexOf(b.state) || a.who.localeCompare(b.who)), ...(mine.length ? mine : [row(SHARED_ACCOUNT, 'none')])]
}
export const STATE_WORDS: Record<Row['state'], string> = { full: 'Full access', edit: 'Can edit', view: 'Can only view', invited: 'Invited, not accepted yet', expired: 'Invitation has expired', none: 'No access' }
/** The shared account can change the website while nothing is locked: what must never stay unnoticed. */
export const openDoor = (s: Show) => !s.locked && s.accounts.some(a => sameLogin(a.login, SHARED_ACCOUNT) && a.level !== 'view')

export type CodeView = {
  can: boolean; give: boolean; owner: string; account: string; mail: string
  repo: { name: string; url: string; branch: string } | null
  where: 'found' | 'unknown' | 'unread' | 'name'                   // unknown = looked and not certain; unread = could not look; name = found, but not named like the code of a website
  named?: string
  access: { private: boolean; locked: boolean; passSeen: boolean; rows: Row[]; open: boolean } | null
  why: 'off' | 'key' | 'setup' | 'unread' | 'not_allowed' | null             // why access is null although the repository is known
}
