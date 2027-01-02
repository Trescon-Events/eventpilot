import { supabaseAdmin } from '@/app/lib/supabase'
import { getGlobalSecret, GLOBAL_SECRET_IDS } from '@/app/lib/integrations/global-secrets'
import { getUrl } from './crawl'
import type { Series } from './profiles-list'
import { ARCHIVE_KIND, archivesOf, isFrozen, pageSignature, type Archive } from './site-archive'
import { scopeOf } from './scope'
import { editionUrl } from './site-details'

/** The archives of each website (the latest published list wins). */
export async function liveArchives(ids: string[]): Promise<Map<string, Archive[]>> {
  if (!ids.length) return new Map()
  const { data, error } = await supabaseAdmin.from('website_versions').select('event_id, snapshot').eq('kind', ARCHIVE_KIND).eq('status', 'published').in('event_id', ids).order('published_at', { ascending: true })
  if (error) throw new Error('The archives could not be read.')
  return new Map((data ?? []).map(v => [v.event_id as string, archivesOf(v.snapshot)]))
}

/** Archives that were taken offline, newest first: they can be put back, because Cloudflare keeps the frozen version. */
export async function removedArchives(id: string, current: Archive[]): Promise<Archive[]> {
  const { data, error } = await supabaseAdmin.from('website_versions').select('snapshot').eq('event_id', id).eq('kind', ARCHIVE_KIND).in('status', ['published', 'superseded']).order('published_at', { ascending: false }).limit(50)
  if (error) throw new Error('The archives could not be read.')
  const out: Archive[] = []
  for (const a of (data ?? []).flatMap(v => archivesOf(v.snapshot))) if (![...current, ...out].some(x => x.at === a.at || x.event_id === a.event_id)) out.push(a)
  return out
}

/** source = the repository Cloudflare publishes the website from, when it is connected to one. */
export type Project = { name: string; canonical_deployment: { url?: string } | null; source?: { type?: string; config?: { owner?: string; repo_name?: string; production_branch?: string } } | null }
export async function projects(account: string, token: string): Promise<Project[]> {
  const out: Project[] = []
  for (let page = 1; page <= 30; page++) {
    const r = await fetch(`https://api.cloudflare.com/client/v4/accounts/${account}/pages/projects?page=${page}&per_page=10`, { headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(15_000) })
    const j = await r.json().catch(() => null) as { result?: Project[]; result_info?: { total_pages?: number } } | null
    if (!r.ok || !j?.result) throw new Error(r.status === 401 || r.status === 403 ? 'Cloudflare did not accept the key. An administrator has to paste a new one on this page.' : 'Cloudflare did not answer. Nothing was changed; try again.')
    out.push(...j.result)
    if (j.result.length < 10 || page >= (j.result_info?.total_pages ?? 99)) break
  }
  return out
}
export async function testPagesKey(account: string, token: string): Promise<string | null> {
  try { return (await projects(account, token)).length ? null : 'The key works, but it shows no websites. Check that it is for the Trescon account.' } catch (e) { return e instanceof Error ? e.message : 'The key could not be tested.' }
}

/** The permanent address of the version that visitors see now. The website is found by comparing pages, not by name, so the frozen copy is proven to be the live website. */
export async function findFrozen(series: Series, folder: string): Promise<string> {
  const token = await getGlobalSecret(GLOBAL_SECRET_IDS.cloudflarePagesReadTrescon)
  if (!token) throw new Error('EventPilot cannot read Cloudflare yet. An administrator pastes a key on this page once.')
  const [list, live] = await Promise.all([projects(series.cloudflareAccount, token), getUrl(editionUrl(series, folder)).then(r => (r.ok ? r.text() : ''))])
  const want = pageSignature(live)
  if (!want) throw new Error('The live website could not be read. Nothing was changed; try again.')
  const urls = list.map(p => p.canonical_deployment?.url ?? '').filter(isFrozen), found: string[] = []
  let i = 0
  await Promise.all(Array.from({ length: 6 }, async () => { while (i < urls.length) { const u = urls[i++]; try { const r = await getUrl(`${u}/`); if (r.ok && pageSignature(await r.text()) === want) found.push(u) } catch { /* another website that does not answer is not a match */ } } }))
  if (found.length === 1) return found[0]
  throw new Error(found.length ? 'Two websites in Cloudflare look exactly the same, so EventPilot cannot be sure which one to keep. Nothing was changed.' : 'EventPilot could not find the published version of this website in Cloudflare. If a new version was published in the last few minutes, wait and try again. Nothing was changed.')
}

/** The version found a moment ago is checked again before it is saved: it is still a published version of the Trescon account, and still the website that visitors see. */
export async function stillFrozen(series: Series, folder: string, origin: string): Promise<boolean> {
  const token = await getGlobalSecret(GLOBAL_SECRET_IDS.cloudflarePagesReadTrescon)
  if (!token || !isFrozen(origin)) return false
  const [list, live, copy] = await Promise.all([projects(series.cloudflareAccount, token), getUrl(editionUrl(series, folder)).then(r => (r.ok ? r.text() : '')), getUrl(`${origin}/`).then(r => (r.ok ? r.text() : ''))])
  return list.some(p => p.canonical_deployment?.url === origin) && !!pageSignature(live) && pageSignature(live) === pageSignature(copy)
}

/** Does the new address already show something else? Free: it does not open, it leads elsewhere, or it only shows this same website (some folders answer for everything that starts with their name).
    When the address cannot be checked, that is an error and not a yes. */
export async function folderTaken(series: Series, base: string, folder: string): Promise<boolean> {
  let r: Response, own: string
  try { [r, own] = await Promise.all([getUrl(editionUrl(series, folder)), getUrl(editionUrl(series, base)).then(x => x.text())]) } catch { throw new Error('The new address could not be checked. Nothing was changed; try again in a minute.') }
  const at = scopeOf(r.url)
  if (r.status === 404 || at?.host !== series.key || !at.base.startsWith(folder)) return false
  if (!r.ok) throw new Error('The new address could not be checked. Nothing was changed; try again in a minute.')
  const there = pageSignature(await r.text())
  return !there || there !== pageSignature(own)
}

/** Is the archive online, with its "has concluded" bar? The router needs up to five minutes after the click. */
export async function archiveIsLive(series: Series, at: string): Promise<boolean> {
  try { const r = await getUrl(`${editionUrl(series, at)}?check=${Date.now()}`); return r.ok && (await r.text()).includes('id="edition-concluded"') } catch { return false }
}
