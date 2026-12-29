import { ghRepo, githubAppConfigured, type Repo } from './github-app'

/* Code access for a website's repo, driven from EventPilot so nobody has to open GitHub.
   Two levels only: 'edit' (GitHub "write": commit, branch, open pull requests) and 'view' (GitHub "read"). Never admin, never owner.
   Needs the GitHub App to hold Administration read/write on the repo (an org owner approves that once); until then every call returns
   { needsPermission: true } and the screen explains how to grant it. People are added by GitHub username; GitHub emails them an invitation to accept. */

export type AccessLevel = 'edit' | 'view'
export type Collaborator = { login: string; avatar: string; level: AccessLevel | 'admin'; locked: boolean }
export type PendingInvite = { id: number; login: string; level: AccessLevel | 'admin' }
export type AccessState = { ok: true; collaborators: Collaborator[]; invitations: PendingInvite[] } | { ok: false; needsPermission?: boolean; notConfigured?: boolean; error?: string }

export const USERNAME_RE = /^[A-Za-z0-9](?:[A-Za-z0-9]|-(?=[A-Za-z0-9])){0,38}$/
const toGh = (l: AccessLevel) => (l === 'edit' ? 'push' : 'pull')
const fromGh = (p: string): AccessLevel | 'admin' => (p === 'admin' || p === 'maintain' ? 'admin' : p === 'pull' || p === 'triage' ? 'view' : 'edit')
const denied = (status: number) => status === 403 || status === 404

export async function listAccess(repo: Repo): Promise<AccessState> {
  if (!githubAppConfigured()) return { ok: false, notConfigured: true }
  const [c, i] = await Promise.all([ghRepo(repo, '/collaborators?affiliation=all&per_page=100'), ghRepo(repo, '/invitations?per_page=100')])
  if (denied(c.status) || denied(i.status)) return { ok: false, needsPermission: true }
  if (!c.ok || !i.ok) return { ok: false, error: `GitHub answered HTTP ${c.ok ? i.status : c.status}.` }
  const arr = (x: unknown) => (Array.isArray(x) ? x : []) as Array<Record<string, unknown>>
  const collaborators = arr(c.json).map(u => {
    const perms = (u.permissions ?? {}) as Record<string, boolean>
    const level = fromGh(perms.admin ? 'admin' : perms.maintain ? 'maintain' : perms.push ? 'push' : 'pull')
    return { login: String(u.login), avatar: String(u.avatar_url ?? ''), level, locked: level === 'admin' }
  })
  const invitations = arr(i.json).map(v => ({ id: Number(v.id), login: String((v.invitee as Record<string, unknown> | null)?.login ?? ''), level: fromGh(String(v.permissions)) }))
  return { ok: true, collaborators, invitations }
}

export async function githubUserExists(login: string): Promise<boolean> {
  const r = await fetch(`https://api.github.com/users/${encodeURIComponent(login)}`, { headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'eventpilot-website-admin' } })
  return r.ok
}

/* Invite (or change the level of) one person. GitHub sends the invitation email; they accept it. Admin-level people are never touched here. */
export async function setAccess(repo: Repo, login: string, level: AccessLevel): Promise<{ ok: boolean; status: 'invited' | 'updated'; error?: string; needsPermission?: boolean }> {
  const cur = await listAccess(repo)
  if (!cur.ok) return { ok: false, status: 'invited', needsPermission: cur.needsPermission, error: cur.error ?? 'Code access is not available yet.' }
  const existing = cur.collaborators.find(c => c.login.toLowerCase() === login.toLowerCase())
  if (existing?.locked) return { ok: false, status: 'updated', error: 'That account is an owner/admin of the repository; change it on GitHub.' }
  const r = await ghRepo(repo, `/collaborators/${encodeURIComponent(login)}`, { method: 'PUT', body: JSON.stringify({ permission: toGh(level) }) })
  if (denied(r.status)) return { ok: false, status: 'invited', needsPermission: r.status === 403, error: 'GitHub refused (the app may lack Administration permission, or that username does not exist).' }
  if (!r.ok) return { ok: false, status: 'invited', error: `GitHub answered HTTP ${r.status}: ${String(r.json.message ?? '')}` }
  return { ok: true, status: r.status === 201 ? 'invited' : 'updated' }
}

export async function removeAccess(repo: Repo, login: string): Promise<{ ok: boolean; error?: string }> {
  const cur = await listAccess(repo)
  if (!cur.ok) return { ok: false, error: cur.error ?? 'Code access is not available yet.' }
  const existing = cur.collaborators.find(c => c.login.toLowerCase() === login.toLowerCase())
  if (existing?.locked) return { ok: false, error: 'That account is an owner/admin of the repository; change it on GitHub.' }
  const inv = cur.invitations.find(v => v.login.toLowerCase() === login.toLowerCase())
  if (inv) { const r = await ghRepo(repo, `/invitations/${inv.id}`, { method: 'DELETE' }); return r.ok ? { ok: true } : { ok: false, error: `GitHub answered HTTP ${r.status}.` } }
  if (!existing) return { ok: false, error: 'That person has no access.' }
  const r = await ghRepo(repo, `/collaborators/${encodeURIComponent(login)}`, { method: 'DELETE' })
  return r.ok ? { ok: true } : { ok: false, error: `GitHub answered HTTP ${r.status}.` }
}

export const repoLabel = (repo: Repo) => `${repo.owner}/${repo.repo}`
