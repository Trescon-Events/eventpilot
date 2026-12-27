import { supabaseAdmin } from '@/app/lib/supabase'
import { getGlobalSecret, GLOBAL_SECRET_IDS } from '@/app/lib/integrations/global-secrets'
import { addWwwRedirect, findZone, removeRule } from './cloudflare'
import { recheckCanonical } from './recheck'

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
  const u = c.undo_info as { account: string; zone_id: string; rule_id: string | null }
  const acct = ACCOUNTS.find(a => a.id === u.account); const token = acct ? await getGlobalSecret(acct.secret) : null
  if (!token || !u.rule_id) return { ok: false, detail: 'Cannot undo automatically (token or rule id missing). Remove the rule named "EventPilot Signals: www to main address" in Cloudflare.' }
  try { await removeRule(token, u.zone_id, u.rule_id) } catch (e) { return { ok: false, detail: e instanceof Error ? e.message : 'Cloudflare refused' } }
  await supabaseAdmin.from('signal_changes').update({ reverted_at: new Date().toISOString(), reverted_why: why }).eq('id', changeId)
  return { ok: true, detail: 'The redirect rule was removed.' }
}

export { recheckCanonical }
