import { commitRepoFile, readRepoFile, type Repo } from './github-app'
import { sameJson } from './same-json'
import { EMPTY_OVERRIDES, OVERRIDES_FILE, type SeoOverrides } from './seo-overrides'
import { seoChanges } from './setting-changes'

/* A website with its own code (DFS, DFWS): its settings are one file in its repository, which its next build reads. The file is compared before it is written, so an edit somebody made there by hand is
   never undone, and read again after an error, so EventPilot never says "nothing happened" about a change the website already has. */
const full = (x: unknown): SeoOverrides => ({ ...EMPTY_OVERRIDES, ...(x && typeof x === 'object' ? x as object : {}) })
/** The settings the website has in its code. Throws when GitHub does not answer; null = not readable as settings. */
async function inCode(repo: Repo): Promise<{ settings: SeoOverrides | null; sha: string | null }> {
  const f = await readRepoFile(repo, OVERRIDES_FILE)
  if (!f) return { settings: full({}), sha: null }
  try { const x = JSON.parse(f.text); return { settings: x && typeof x === 'object' && !Array.isArray(x) ? full(x) : null, sha: f.sha } } catch { return { settings: null, sha: f.sha } }
}
/** Does the website's code already have exactly these settings? null = GitHub did not answer. */
export async function codeHas(repo: Repo, settings: unknown): Promise<boolean | null> {
  try { const now = (await inCode(repo)).settings; return !!now && sameJson(now, full(settings)) } catch { return null }
}
export type HandOver = { state: 'done'; commit: string | null } | { state: 'edited'; what: string[] } | { state: 'failed' } | { state: 'unknown' }
/** live = what EventPilot published last. 'failed' = certainly not in the code; 'unknown' = nobody can tell yet. */
export async function handOver(repo: Repo, live: SeoOverrides, next: SeoOverrides, message: string): Promise<HandOver> {
  let was: Awaited<ReturnType<typeof inCode>>
  try { was = await inCode(repo) } catch { return { state: 'failed' } }      // nothing was written
  if (was.settings && sameJson(was.settings, full(next))) return { state: 'done', commit: null }      // an earlier attempt got through
  if (!was.settings || !sameJson(was.settings, full(live))) return { state: 'edited', what: was.settings ? seoChanges(full(live), was.settings) : [] }
  try { return { state: 'done', commit: await commitRepoFile(repo, { path: OVERRIDES_FILE, text: JSON.stringify(next, null, 2) + '\n', message, branch: 'main', sha: was.sha }) } }
  catch (e) {
    console.error('[website-own-site] commit:', e instanceof Error ? e.message : e)
    const has = await codeHas(repo, next); return has === null ? { state: 'unknown' } : has ? { state: 'done', commit: null } : { state: 'failed' }
  }
}
