/* GitHub client for Signals' automatic fixes. One fine-grained token per GitHub organisation (Trescon, DIFC), with Contents and Pull requests write.
   It only ever edits one named file in one named repo, through a branch and a pull request, and only the repos mapped to a managed domain.
   All calls are plain REST so they can be reviewed in one place. */
const API = 'https://api.github.com'
const hdr = (t: string) => ({ Authorization: `Bearer ${t}`, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28', 'Content-Type': 'application/json' })
async function gh<T>(t: string, method: string, path: string, body?: unknown): Promise<{ status: number; data: T }> {
  const r = await fetch(`${API}${path}`, { method, headers: hdr(t), body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(20_000) })
  return { status: r.status, data: (await r.json().catch(() => ({}))) as T }
}
const b64 = (s: string) => Buffer.from(s, 'utf8').toString('base64')
const unb64 = (s: string) => Buffer.from(s, 'base64').toString('utf8')

export async function verifyGithubToken(token: string, org: string): Promise<{ ok: boolean; detail: string; repos?: number }> {
  const r = await gh<{ message?: string }[]>(token, 'GET', `/orgs/${org}/repos?per_page=100&type=all`)
  if (r.status === 200) return { ok: true, repos: (r.data as unknown[]).length, detail: `The token can see ${(r.data as unknown[]).length} repositories in ${org}.` }
  if (r.status === 401) return { ok: false, detail: 'GitHub says the token is invalid or expired.' }
  return { ok: false, detail: `GitHub answered ${r.status}. Check the token covers the ${org} organisation (resource owner) and all its repositories.` }
}

export type RepoFile = { content: string; sha: string; blobSha: string }
export async function getFile(token: string, repo: string, path: string, ref?: string): Promise<RepoFile | null> {
  const r = await gh<{ content?: string; sha?: string }>(token, 'GET', `/repos/${repo}/contents/${encodeURIComponent(path).replace(/%2F/g, '/')}${ref ? `?ref=${encodeURIComponent(ref)}` : ''}`)
  if (r.status !== 200 || !r.data.content || !r.data.sha) return null
  return { content: unb64(r.data.content), sha: r.data.sha, blobSha: r.data.sha }
}
export async function getBlob(token: string, repo: string, sha: string): Promise<string | null> {
  const r = await gh<{ content?: string }>(token, 'GET', `/repos/${repo}/git/blobs/${sha}`); return r.status === 200 && r.data.content ? unb64(r.data.content) : null
}

/** Opens a branch, commits the new file content, opens a PR, waits briefly for checks, merges (squash) when nothing is failing. */
export async function changeFileViaPr(token: string, repo: string, path: string, newContent: string, fileSha: string, title: string, body: string):
  Promise<{ ok: boolean; merged: boolean; prUrl?: string; mergeSha?: string; detail: string }> {
  const info = await gh<{ default_branch?: string }>(token, 'GET', `/repos/${repo}`); const base = info.data.default_branch
  if (info.status !== 200 || !base) return { ok: false, merged: false, detail: `GitHub could not open ${repo} (${info.status}).` }
  const head = await gh<{ object?: { sha?: string } }>(token, 'GET', `/repos/${repo}/git/ref/heads/${base}`)
  if (!head.data.object?.sha) return { ok: false, merged: false, detail: 'Could not read the main branch.' }
  const branch = `eventpilot-signals/fix-${Date.now().toString(36)}`
  const mk = await gh(token, 'POST', `/repos/${repo}/git/refs`, { ref: `refs/heads/${branch}`, sha: head.data.object.sha })
  if (mk.status !== 201) return { ok: false, merged: false, detail: `Could not create a branch (${mk.status}).` }
  const put = await gh<{ commit?: { sha?: string } }>(token, 'PUT', `/repos/${repo}/contents/${encodeURIComponent(path).replace(/%2F/g, '/')}`, { message: title, content: b64(newContent), sha: fileSha, branch })
  if (put.status !== 200 || !put.data.commit?.sha) { await gh(token, 'DELETE', `/repos/${repo}/git/refs/heads/${branch}`); return { ok: false, merged: false, detail: `Could not commit the change (${put.status}).` } }
  const pr = await gh<{ number?: number; html_url?: string }>(token, 'POST', `/repos/${repo}/pulls`, { title, head: branch, base, body })
  if (pr.status !== 201 || !pr.data.number) return { ok: false, merged: false, detail: `Could not open the pull request (${pr.status}).` }
  const sha = put.data.commit.sha; let failing = false; let pending = false
  for (let i = 0; i < 6; i++) {
    await new Promise(r => setTimeout(r, 10_000))
    const cr = await gh<{ check_runs?: { status: string; conclusion: string | null }[] }>(token, 'GET', `/repos/${repo}/commits/${sha}/check-runs`)
    const runs = cr.data.check_runs ?? []
    failing = runs.some(x => x.status === 'completed' && !['success', 'neutral', 'skipped'].includes(x.conclusion ?? ''))
    pending = runs.some(x => x.status !== 'completed')
    if (failing || !pending) break
  }
  if (failing || pending) return { ok: false, merged: false, prUrl: pr.data.html_url, detail: `Opened a pull request but did not merge it because the repo's checks ${failing ? 'failed' : 'are still running'}. A person should look.` }
  const mg = await gh<{ sha?: string; message?: string }>(token, 'PUT', `/repos/${repo}/pulls/${pr.data.number}/merge`, { merge_method: 'squash', commit_title: title })
  if (mg.status !== 200) return { ok: false, merged: false, prUrl: pr.data.html_url, detail: `Opened a pull request but GitHub would not merge it (${mg.status}: ${mg.data.message ?? 'rules require a review'}). A person should look.` }
  await gh(token, 'DELETE', `/repos/${repo}/git/refs/heads/${branch}`)
  return { ok: true, merged: true, prUrl: pr.data.html_url, mergeSha: mg.data.sha, detail: `Merged ${pr.data.html_url}` }
}
