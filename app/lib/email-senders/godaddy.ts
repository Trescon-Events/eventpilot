import { supabaseAdmin } from '@/app/lib/supabase'
import { sendAlert } from '@/app/lib/alerts/send'
import { getGlobalSecret, getGlobalSecretStatus, setGlobalSecret } from '@/app/lib/integrations/global-secrets'

/* GoDaddy connection (read-only). A Personal Access Token with ONLY the domains.domain:read scope is pasted once by an admin; it is stored encrypted in the
   database (global_integration_secrets), never in an env var or shown again. The daily job reads the account's domain list (expiry, auto-renew, lock, privacy)
   and records it against our registry; domains in the account but not in our registry are reported. Nothing here can change anything at GoDaddy. */
export const GODADDY_SECRET_ID = 'godaddy_pat'
const BASE = 'https://api.godaddy.com'
export const GODADDY_WRITE_SECRET_ID = 'godaddy_write_pat'
export const godaddyStatus = () => getGlobalSecretStatus(GODADDY_SECRET_ID)
/* The WRITE token (domains.domain:read + domains.domain:update + domains.dns:update) is stored separately from the read-only one and is only used by the approved fix and auto-renew actions. */
export const godaddyWriteStatus = () => getGlobalSecretStatus(GODADDY_WRITE_SECRET_ID)
export const saveGodaddyWriteToken = (t: string, staffId: string) => setGlobalSecret(GODADDY_WRITE_SECRET_ID, 'GoDaddy write token: DNS + auto-renew (Email Senders)', t.trim(), staffId)
/** Harmless check that the write token is accepted: one read call, no changes. */
export async function testGodaddyWrite(): Promise<{ ok: boolean; message: string }> {
  const t = await getGlobalSecret(GODADDY_WRITE_SECRET_ID)
  if (!t) return { ok: false, message: 'No write token saved.' }
  const r = await fetch(`${BASE}/v3/domains/domain-names?pageSize=1`, { headers: { Authorization: `Bearer ${t}`, Accept: 'application/json' }, signal: AbortSignal.timeout(20_000) }).catch(() => null)
  if (!r) return { ok: false, message: 'Could not reach GoDaddy.' }
  if (r.status === 401) return { ok: false, message: 'GoDaddy did not accept the token (401). Copy the token value shown once at creation, not its name, and use Replace token.' }
  if (r.status === 403) return { ok: false, message: 'GoDaddy refused (403): the token lacks permission to read domains.' }
  return r.ok ? { ok: true, message: 'GoDaddy accepts the write token. (Write permissions themselves are only exercised when a change is applied.)' } : { ok: false, message: `GoDaddy answered ${r.status}.` }
}
export const saveGodaddyToken = (t: string, staffId: string) => setGlobalSecret(GODADDY_SECRET_ID, 'GoDaddy read-only token (Email Senders)', t.trim(), staffId)

/** GoDaddy reports expiry as a UTC instant, so a late-evening expiry reads one day earlier than the portfolio page and the public record. A difference of a day or less is the same date. */
export function sameExpiry(a: string | null, b: string | null): boolean {
  if (!a || !b) return a === b
  return Math.abs(new Date(a + 'T00:00:00Z').getTime() - new Date(b + 'T00:00:00Z').getTime()) <= 86_400_000
}
export type GdDomain = { domain: string; status: string | null; expiry: string | null; autoRenew: boolean | null; privacy: boolean | null; locked: boolean | null; nameservers: string[] }
type Item = { domain?: string; status?: string; expiresAt?: string; autoRenew?: boolean; privacy?: boolean; transferLock?: boolean; nameServers?: string[] }
export function parseGodaddyItems(items: Item[]): GdDomain[] {
  return items.filter(i => typeof i.domain === 'string').map(i => ({ domain: i.domain!.toLowerCase(), status: i.status ?? null, expiry: i.expiresAt && /^\d{4}-\d{2}-\d{2}/.test(i.expiresAt) ? i.expiresAt.slice(0, 10) : null, autoRenew: typeof i.autoRenew === 'boolean' ? i.autoRenew : null, privacy: typeof i.privacy === 'boolean' ? i.privacy : null, locked: typeof i.transferLock === 'boolean' ? i.transferLock : null, nameservers: i.nameServers ?? [] }))
}

export async function listGodaddyDomains(): Promise<{ ok: true; domains: GdDomain[] } | { ok: false; error: string }> {
  const token = await getGlobalSecret(GODADDY_SECRET_ID)
  if (!token) return { ok: false, error: 'GoDaddy is not connected.' }
  const all: GdDomain[] = []; let pageToken = ''
  for (let i = 0; i < 20; i++) {
    const r = await fetch(`${BASE}/v3/domains/domain-names?pageSize=100${pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : ''}`, { headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' }, signal: AbortSignal.timeout(20_000) }).catch(() => null)
    if (!r) return { ok: false, error: 'Could not reach GoDaddy.' }
    if (r.status === 401) return { ok: false, error: 'GoDaddy did not accept the saved token (401). On GoDaddy the token shows as "Never used" when the pasted value is not the real token. Create a new token, copy the token value shown once on creation (not its name or ID) and use Replace token.' }
    if (r.status === 403) return { ok: false, error: 'GoDaddy refused: the token lacks the domains.domain:read permission, or the account is not eligible for the Domains API.' }
    if (!r.ok) return { ok: false, error: `GoDaddy answered ${r.status}.` }
    const j = await r.json().catch(() => ({})) as { items?: Item[]; links?: { next?: string } | { rel?: string; href?: string }[] }
    all.push(...parseGodaddyItems(j.items ?? []))
    const next = Array.isArray(j.links) ? j.links.find(l => l.rel === 'next')?.href : j.links?.next
    const tok = next ? new URL(next, BASE).searchParams.get('pageToken') : null
    if (!tok) break; pageToken = tok
  }
  return { ok: true, domains: all }
}

/** Daily sync: copies expiry, auto-renew and registrar into the registry for domains we know; returns the ones GoDaddy has that we do not track. Never throws. */
export async function syncGodaddy(): Promise<{ skipped?: string; matched?: number; updated?: number; added?: string[]; untracked?: string[]; missing?: string[] }> {
  try {
    if (!(await godaddyStatus()).configured) return { skipped: 'GoDaddy is not connected' }
    const res = await listGodaddyDomains()
    if (!res.ok) { await supabaseAdmin.from('email_audit').insert({ actor_id: null, actor_name: 'Daily check', action: 'godaddy_sync_failed', entity: 'integration', entity_id: 'godaddy', reason: res.error }); return { skipped: res.error } }
    const { data: doms } = await supabaseAdmin.from('email_domains').select('id, domain, expiry_date, auto_renew, registrar, dns_host, notes').neq('lifecycle', 'retired')
    const byName = new Map(res.domains.map(d => [d.domain, d])); let matched = 0, updated = 0
    for (const d of doms ?? []) {
      const g = byName.get(d.domain.toLowerCase()); if (!g) continue
      matched++
      const patch: Record<string, unknown> = {}
      if (g.expiry && !sameExpiry(g.expiry, d.expiry_date)) patch.expiry_date = g.expiry
      if (g.autoRenew !== null && g.autoRenew !== d.auto_renew) patch.auto_renew = g.autoRenew
      if (d.registrar !== 'GoDaddy') patch.registrar = 'GoDaddy'
      if (!d.notes?.includes('[godaddy-synced]')) patch.notes = `${d.notes ? d.notes + ' ' : ''}[godaddy-synced]`
      if (!Object.keys(patch).length) continue
      await supabaseAdmin.from('email_domains').update(patch).eq('id', d.id); updated++
      await supabaseAdmin.from('email_audit').insert({ actor_id: null, actor_name: 'Daily check', action: 'updated', entity: 'email_domains', entity_id: d.id, before: { expiry_date: d.expiry_date, auto_renew: d.auto_renew, registrar: d.registrar }, after: patch, reason: 'Read from the GoDaddy account' })
    }
    const ours = new Set((doms ?? []).map(d => d.domain.toLowerCase()))
    // A domain bought at GoDaddy appears in the registry by itself (as 'portfolio', nothing assumed about its purpose) and the admins are told once, with the steps to classify it.
    const { data: retired } = await supabaseAdmin.from('email_domains').select('domain').eq('lifecycle', 'retired')
    const gone = new Set((retired ?? []).map(d => d.domain.toLowerCase()))
    const added: string[] = []
    for (const g of res.domains.filter(x => !ours.has(x.domain) && !gone.has(x.domain))) {
      const { data: row, error } = await supabaseAdmin.from('email_domains').insert({ domain: g.domain, kind: 'other', tracking: 'portfolio', registrar: 'GoDaddy', expiry_date: g.expiry, auto_renew: g.autoRenew, lifecycle: 'planned', notes: '[godaddy-synced] Added automatically when it appeared in the GoDaddy account.' }).select('id').single()
      if (error || !row) continue
      added.push(g.domain)
      await supabaseAdmin.from('email_audit').insert({ actor_id: null, actor_name: 'Daily check', action: 'created', entity: 'email_domains', entity_id: row.id, after: { domain: g.domain, expiry_date: g.expiry }, reason: 'New domain found in the GoDaddy account.' })
    }
    if (added.length) await sendAlert('email_sender_digest', { subject: `New domain${added.length > 1 ? 's' : ''} found in GoDaddy: ${added.join(', ')}`, html: `<p>EventPilot found ${added.length} new domain${added.length > 1 ? 's' : ''} in the GoDaddy account and added ${added.length > 1 ? 'them' : 'it'} to the registry: <b>${added.join(', ')}</b>.</p><p><b>What to do:</b> open Email Senders > Domains, click the domain, and set what it is for (kind and purpose) and the yearly renewal cost. If it will send email, link it to an event. If it is only a reserved name, leave it as is: it is tracked for expiry either way. EventPilot works out the Microsoft tenant and DNS host by itself.</p><p><a href="https://eventpilot.tresconglobal.com/admin/marketing/email-senders/domains">Open Domains</a></p>`, bellTitle: 'New domain found in GoDaddy', bellBody: added.join(', '), link: '/admin/marketing/email-senders/domains' }).catch(() => false)
    return { matched, updated, added, untracked: res.domains.filter(g => !ours.has(g.domain) && !added.includes(g.domain) && !gone.has(g.domain)).map(g => g.domain), missing: (doms ?? []).filter(d => !byName.has(d.domain.toLowerCase())).map(d => d.domain) }
  } catch (e) { return { skipped: e instanceof Error ? e.message : 'failed' } }
}
