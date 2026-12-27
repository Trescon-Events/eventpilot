import { supabaseAdmin } from '@/app/lib/supabase'
import { getGlobalSecret, GLOBAL_SECRET_IDS } from '@/app/lib/integrations/global-secrets'
import { addWwwRedirect, findZone, removeRule } from './cloudflare'
import { recheckCanonical } from './recheck'
import { canonicalOf } from './recheck'
import { setCanonical } from './canonical-fix'
import { changeFileViaPr, getBlob, getFile } from './github'

/* Level-2 actions: changes the system makes by itself. Each action is a fixed playbook step. The email never chooses the target:
   the domain must be in the managed list (Signals > Settings) or the Site Registry. Every change is recorded with what is needed to undo it,
   verified afterwards, and reverted automatically if the fix did not work. Capped per day. DNS, billing, security, permissions and legal terms are not here and never will be. */

export const DAILY_CAP = 10
export type ActionResult = { ok: boolean; detail: string; changeId?: string }
const ACCOUNTS = [{ id: 'trescon', label: 'Trescon', secret: GLOBAL_SECRET_IDS.cloudflareRedirectTokenTrescon }, { id: 'difc', label: 'DIFC IH Events', secret: GLOBAL_SECRET_IDS.cloudflareRedirectTokenDifc }] as const

async function locate(domain: string): Promise<{ token: string; account: string; zoneId: string } | null> {
  for (const a of ACCOUNTS) {
    const token = await getGlobalSecret(a.secret); if (!token) continue
    const zoneId = await findZone(token, domain).catch(() => null)
    if (zoneId) return { token, account: a.id, zoneId }
  }
  return null
}
async function changesToday(): Promise<number> {
  const { count } = await supabaseAdmin.from('signal_changes').select('id', { count: 'exact', head: true }).gte('applied_at', new Date(Date.now() - 86_400_000).toISOString())
  return count ?? 0
}
const wait = (ms: number) => new Promise(r => setTimeout(r, ms))

/** Make www.<domain> redirect to <domain> (301). Verifies by fetching it; removes the rule again if it did not work. */
export async function ensureWwwRedirect(domain: string): Promise<ActionResult> {
  if (await changesToday() >= DAILY_CAP) return { ok: false, detail: `Not changed: the daily limit of ${DAILY_CAP} automatic changes was reached.` }
  const where = await locate(domain)
  if (!where) return { ok: false, detail: 'Not changed: no Cloudflare token with access to this domain is saved (Signals > Settings > Action access).' }
  let added: { added: boolean; ruleId: string | null }
  try { added = await addWwwRedirect(where.token, where.zoneId, domain) } catch (e) { return { ok: false, detail: `Not changed: ${e instanceof Error ? e.message : 'Cloudflare refused'}.` } }
  if (!added.added) return { ok: true, detail: 'A www redirect already exists in Cloudflare. Nothing was changed.' }
  const { data: ch } = await supabaseAdmin.from('signal_changes').insert({ kind: 'cf_www_redirect', domain, detail: `Added a 301 redirect from www.${domain} to ${domain} in Cloudflare (${where.account}).`, undo_info: { account: where.account, zone_id: where.zoneId, rule_id: added.ruleId } }).select('id').single()
  let ok = false
  for (let i = 0; i < 6 && !ok; i++) { await wait(4000); ok = await redirects(domain) }
  if (ok) { await supabaseAdmin.from('signal_changes').update({ verified_ok: true }).eq('id', ch?.id); return { ok: true, changeId: ch?.id, detail: `Added a 301 redirect from www.${domain} to ${domain} in Cloudflare and confirmed it works. It can be undone from the log.` } }
  await supabaseAdmin.from('signal_changes').update({ verified_ok: false }).eq('id', ch?.id)
  const r = await undoChange(ch?.id as string, 'The redirect did not work when checked, so it was removed again.')
  return { ok: false, changeId: ch?.id, detail: `Added a redirect but it did not work when checked, so it was removed again${r.ok ? '' : ' (removal failed: please check Cloudflare)'}.` }
}

async function redirects(domain: string): Promise<boolean> {
  try { const r = await fetch(`https://www.${domain}/`, { redirect: 'manual', signal: AbortSignal.timeout(8000) }); return [301, 308].includes(r.status) && (r.headers.get('location') ?? '').toLowerCase().startsWith(`https://${domain}`) } catch { return false }
}

export async function undoChange(changeId: string, why: string): Promise<{ ok: boolean; detail: string }> {
  const { data: c } = await supabaseAdmin.from('signal_changes').select('*').eq('id', changeId).maybeSingle()
  if (!c) return { ok: false, detail: 'Change not found.' }
  if (c.reverted_at) return { ok: true, detail: 'Already undone.' }
  if (c.kind === 'gh_canonical') return undoGithub(c, why)
  const u = c.undo_info as { account: string; zone_id: string; rule_id: string | null }
  const acct = ACCOUNTS.find(a => a.id === u.account); const token = acct ? await getGlobalSecret(acct.secret) : null
  if (!token || !u.rule_id) return { ok: false, detail: 'Cannot undo automatically (token or rule id missing). Remove the rule named "EventPilot Signals: www to main address" in Cloudflare.' }
  try { await removeRule(token, u.zone_id, u.rule_id) } catch (e) { return { ok: false, detail: e instanceof Error ? e.message : 'Cloudflare refused' } }
  await supabaseAdmin.from('signal_changes').update({ reverted_at: new Date().toISOString(), reverted_why: why }).eq('id', changeId)
  return { ok: true, detail: 'The redirect rule was removed.' }
}

export { recheckCanonical }


/* ── GitHub: canonical tag fix (level 2) ───────────────────────────────────────────────────────────────────────────────────────────── */
const GH = { trescon: GLOBAL_SECRET_IDS.githubFixTokenTrescon, difc: GLOBAL_SECRET_IDS.githubFixTokenDifc } as const

async function liveCanonicalOk(domain: string): Promise<boolean> {
  try { const r = await fetch(`https://${domain}/`, { signal: AbortSignal.timeout(10_000), headers: { 'Cache-Control': 'no-cache' } }); if (r.status !== 200) return false; return (canonicalOf(await r.text()) ?? '').replace(/\/$/, '') === `https://${domain}` } catch { return false }
}

/** Sets the canonical tag on the home page of a managed domain through a pull request, merges it when the repo's checks allow, and records how to undo it.
 *  The domain must be in the managed list with a repo and a static page file. Verification happens on later runs (verifyPendingFixes). */
export async function ensureCanonicalFix(domain: string): Promise<ActionResult> {
  if (await changesToday() >= DAILY_CAP) return { ok: false, detail: `Not changed: the daily limit of ${DAILY_CAP} automatic changes was reached.` }
  const { data: m } = await supabaseAdmin.from('signal_managed_domains').select('org, repo, page_path').eq('domain', domain).maybeSingle()
  if (!m?.repo || !m.page_path || (m.org !== 'trescon' && m.org !== 'difc')) return { ok: false, detail: 'Not changed: this domain has no repository and page file set up for automatic fixes, so a person must add the tag.' }
  const token = await getGlobalSecret(GH[m.org as 'trescon' | 'difc']); if (!token) return { ok: false, detail: `Not changed: no GitHub token is saved for ${m.org} (Signals > Settings > Action access).` }
  const file = await getFile(token, m.repo, m.page_path); if (!file) return { ok: false, detail: `Not changed: could not read ${m.page_path} in ${m.repo}.` }
  const fix = setCanonical(file.content, domain)
  if (!fix.ok) return { ok: false, detail: `Not changed: ${fix.reason}` }
  if (!fix.changed) return { ok: true, detail: 'The page file already has the right canonical tag. Nothing was changed.' }
  const res = await changeFileViaPr(token, m.repo, m.page_path, fix.html, file.sha, `Set canonical tag to https://${domain}/`, `Automatic fix by EventPilot Signals for a Search Console "duplicate without canonical" notice.\n\nOnly the canonical tag of ${m.page_path} changed (was: ${fix.was ?? 'none'}).`)
  if (!res.merged) return { ok: false, detail: res.detail }
  const { data: ch } = await supabaseAdmin.from('signal_changes').insert({ kind: 'gh_canonical', domain, detail: `Set the canonical tag in ${m.repo}/${m.page_path} to https://${domain}/ (${res.prUrl}).`,
    undo_info: { org: m.org, repo: m.repo, path: m.page_path, prev_blob_sha: file.blobSha, pr: res.prUrl } }).select('id').single()
  return { ok: true, changeId: ch?.id, detail: `Set the canonical tag in ${m.repo} (${res.prUrl}). The site deploys by itself; the live page is verified on the next runs and the change is reverted automatically if it is not right.` }
}

/** Called at the start of every scan: checks fixes that are waiting for their live verification. Right = mark verified. Still wrong after 20 minutes = revert it. */
export async function verifyPendingFixes(): Promise<{ verified: number; reverted: number; revertedItems: string[] }> {
  const revertedItems: string[] = []
  const { data } = await supabaseAdmin.from('signal_changes').select('id, domain, applied_at, item_id').eq('kind', 'gh_canonical').is('verified_ok', null).is('reverted_at', null)
  let verified = 0, reverted = 0
  for (const c of data ?? []) {
    if (await liveCanonicalOk(c.domain)) { await supabaseAdmin.from('signal_changes').update({ verified_ok: true }).eq('id', c.id); verified++; continue }
    if (Date.now() - new Date(c.applied_at).getTime() > 20 * 60_000) {
      await supabaseAdmin.from('signal_changes').update({ verified_ok: false }).eq('id', c.id)
      const r = await undoChange(c.id, 'The live page did not show the right canonical tag within 20 minutes, so the change was reverted.'); if (r.ok) { reverted++; if (c.item_id) revertedItems.push(c.item_id) }
    }
  }
  return { verified, reverted, revertedItems }
}

async function undoGithub(c: { id: string; undo_info: unknown }, why: string): Promise<{ ok: boolean; detail: string }> {
  const u = c.undo_info as { org: 'trescon' | 'difc'; repo: string; path: string; prev_blob_sha: string }
  const token = await getGlobalSecret(GH[u.org]); if (!token) return { ok: false, detail: 'Cannot undo automatically: the GitHub token is missing. Revert the "Set canonical tag" commit in the repo by hand.' }
  const prev = await getBlob(token, u.repo, u.prev_blob_sha); const cur = await getFile(token, u.repo, u.path)
  if (prev === null || !cur) return { ok: false, detail: 'Cannot undo automatically: could not read the file. Revert the "Set canonical tag" commit in the repo by hand.' }
  const r = await changeFileViaPr(token, u.repo, u.path, prev, cur.sha, 'Revert: restore previous canonical tag (EventPilot Signals)', `Automatic revert by EventPilot Signals. Reason: ${why}`)
  if (!r.merged) return { ok: false, detail: r.detail }
  await supabaseAdmin.from('signal_changes').update({ reverted_at: new Date().toISOString(), reverted_why: why }).eq('id', c.id)
  return { ok: true, detail: 'The previous version of the page was restored through a pull request.' }
}
