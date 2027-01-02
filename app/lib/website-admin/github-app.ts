import { createSign } from 'crypto'

/* GitHub App client for Website Admin: commits files to a website's repo (which one comes from lib/website-admin/profiles.ts) as the "DFS Website Admin" app.
   The app is installed on those website repositories only, with Contents read/write + Metadata read, plus Administration read/write once an org owner approves it (needed only for the Code access tab: invite/remove collaborators).
   Env: GITHUB_APP_ID, GITHUB_APP_INSTALLATION_ID, GITHUB_APP_PRIVATE_KEY_B64 (the .pem, base64 on one line). Never log these. */

export type Repo = { owner: string; repo: string }
const API = 'https://api.github.com'
const b64url = (b: Buffer | string) => Buffer.from(b).toString('base64').replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_')

export function githubAppConfigured(): boolean {
  return !!(process.env.GITHUB_APP_ID && process.env.GITHUB_APP_INSTALLATION_ID && process.env.GITHUB_APP_PRIVATE_KEY_B64)
}

function appJwt(): string {
  const key = Buffer.from(process.env.GITHUB_APP_PRIVATE_KEY_B64 ?? '', 'base64').toString('utf8')
  const now = Math.floor(Date.now() / 1000)
  const head = b64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }))
  const body = b64url(JSON.stringify({ iat: now - 60, exp: now + 540, iss: process.env.GITHUB_APP_ID }))
  const sig = createSign('RSA-SHA256').update(`${head}.${body}`).sign(key)
  return `${head}.${body}.${b64url(sig)}`
}

let cached: { token: string; exp: number } | null = null
async function installationToken(): Promise<string> {
  if (cached && cached.exp > Date.now() + 60_000) return cached.token
  const res = await fetch(`${API}/app/installations/${process.env.GITHUB_APP_INSTALLATION_ID}/access_tokens`, {
    method: 'POST', headers: { Authorization: `Bearer ${appJwt()}`, Accept: 'application/vnd.github+json', 'User-Agent': 'eventpilot-website-admin' },
  })
  const j = await res.json().catch(() => ({})) as { token?: string; expires_at?: string; message?: string }
  if (!res.ok || !j.token) throw new Error(`GitHub app token failed (HTTP ${res.status}): ${j.message ?? ''}`)
  cached = { token: j.token, exp: new Date(j.expires_at ?? Date.now() + 3_000_000).getTime() }
  return j.token
}

async function gh(target: Repo, path: string, init: RequestInit = {}) {
  const res = await fetch(`${API}/repos/${target.owner}/${target.repo}${path}`, {
    signal: AbortSignal.timeout(20_000), cache: 'no-store', ...init, headers: { Authorization: `Bearer ${await installationToken()}`, Accept: 'application/vnd.github+json', 'User-Agent': 'eventpilot-website-admin', 'Content-Type': 'application/json', ...(init.headers ?? {}) },
  })
  const j = await res.json().catch(() => ({})) as Record<string, unknown>
  return { ok: res.ok, status: res.status, json: j }
}

/* Raw repo-scoped call for the code-access feature (collaborators/invitations); same app token as the content commits. */
export const ghRepo = gh

/* Reads a text file from the repo (null if it does not exist). */
export async function readRepoFile(target: Repo, path: string, ref = 'main'): Promise<{ text: string; sha: string } | null> {
  const r = await gh(target, `/contents/${encodeURI(path)}?ref=${encodeURIComponent(ref)}`)
  if (r.status === 404) return null
  if (!r.ok) throw new Error(`GitHub read failed (HTTP ${r.status})`)
  return { text: Buffer.from(String(r.json.content ?? ''), 'base64').toString('utf8'), sha: String(r.json.sha) }
}

/* Commits one file to a branch (the file is created or replaced). Returns the commit SHA. sha = the file as the caller read it (null = there was none): GitHub refuses when somebody changed it since. */
export async function commitRepoFile(target: Repo, opts: { path: string; text: string; message: string; branch: string; sha?: string | null }): Promise<string> {
  const existing = opts.sha !== undefined ? opts.sha && { sha: opts.sha } : await readRepoFile(target, opts.path, opts.branch)
  const r = await gh(target, `/contents/${encodeURI(opts.path)}`, { method: 'PUT', body: JSON.stringify({
    message: opts.message, content: Buffer.from(opts.text, 'utf8').toString('base64'), branch: opts.branch, ...(existing ? { sha: existing.sha } : {}),
  }) })
  if (!r.ok) throw new Error(`GitHub commit failed (HTTP ${r.status}): ${String(r.json.message ?? '')}`)
  return String((r.json.commit as { sha?: string } | undefined)?.sha ?? '')
}

/* Test helpers: a throwaway branch off main. */
export async function createBranch(target: Repo, name: string): Promise<void> {
  const base = await gh(target, '/git/ref/heads/main'); if (!base.ok) throw new Error(`cannot read main (HTTP ${base.status})`)
  const sha = String((base.json.object as { sha: string }).sha)
  const r = await gh(target, '/git/refs', { method: 'POST', body: JSON.stringify({ ref: `refs/heads/${name}`, sha }) })
  if (!r.ok) throw new Error(`cannot create branch (HTTP ${r.status}): ${String(r.json.message ?? '')}`)
}
export async function deleteBranch(target: Repo, name: string): Promise<void> { await gh(target, `/git/refs/heads/${name}`, { method: 'DELETE' }) }
