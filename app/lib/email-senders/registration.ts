import { supabaseAdmin } from '@/app/lib/supabase'

/* Domain registration facts (expiry date, registrar) from the public RDAP records: no account or key needed. Used for every domain; where the GoDaddy
   connection is on, GoDaddy's own figures (expiry, auto-renew) overwrite these because they come from the account itself. */
type Rdap = { events?: { eventAction?: string; eventDate?: string }[]; entities?: { roles?: string[]; vcardArray?: [string, [string, unknown, string, string][]] }[] }
export function parseRdap(j: Rdap): { expiry: string | null; registrar: string | null } {
  const ev = (j.events ?? []).find(e => e.eventAction === 'expiration')
  const expiry = ev?.eventDate && /^\d{4}-\d{2}-\d{2}/.test(ev.eventDate) ? ev.eventDate.slice(0, 10) : null
  const reg = (j.entities ?? []).find(e => e.roles?.includes('registrar'))
  const fn = reg?.vcardArray?.[1]?.find(p => p[0] === 'fn')?.[3]
  const name = typeof fn === 'string' && fn.trim() ? fn.trim() : null
  return { expiry, registrar: name && /godaddy/i.test(name) ? 'GoDaddy' : name }
}

const UA = { 'User-Agent': 'EventPilot-domain-watch/1.0', Accept: 'application/rdap+json' }
let bootstrap: Map<string, string> | null = null
/** The IANA RDAP bootstrap file says which RDAP server answers for each top-level domain (com, events, ...). Fetched once per run. */
async function rdapBase(tld: string): Promise<string | null> {
  if (!bootstrap) {
    try {
      const j = await (await fetch('https://data.iana.org/rdap/dns.json', { headers: UA, signal: AbortSignal.timeout(10_000) })).json() as { services: [string[], string[]][] }
      bootstrap = new Map(); for (const [tlds, urls] of j.services) for (const t of tlds) bootstrap.set(t.toLowerCase(), urls.find(u => u.startsWith('https')) ?? urls[0])
    } catch { return null }
  }
  return bootstrap.get(tld.toLowerCase()) ?? null
}

export async function lookupRdap(domain: string): Promise<{ expiry: string | null; registrar: string | null } | null> {
  try {
    const base = await rdapBase(domain.split('.').pop() ?? '')
    if (!base) return null
    const r = await fetch(`${base.replace(/\/$/, '')}/domain/${encodeURIComponent(domain)}`, { redirect: 'follow', signal: AbortSignal.timeout(10_000), headers: UA })
    return r.ok ? parseRdap(await r.json()) : null
  } catch { return null }
}

/** Fills expiry_date for every live domain from RDAP (and the registrar when none is recorded). Skips domains the GoDaddy sync owns. Writes an audit row per change. */
export async function syncRegistration(): Promise<{ checked: number; updated: number; failed: string[] }> {
  const { data: doms } = await supabaseAdmin.from('email_domains').select('id, domain, expiry_date, registrar, notes').neq('lifecycle', 'retired')
  let updated = 0; const failed: string[] = []
  for (const d of doms ?? []) {
    if (d.registrar === 'GoDaddy' && d.notes?.includes('[godaddy-synced]')) continue
    const r = await lookupRdap(d.domain)
    if (!r || !r.expiry) { failed.push(d.domain); continue }
    const patch: Record<string, unknown> = {}
    if (r.expiry !== d.expiry_date) patch.expiry_date = r.expiry
    if (!d.registrar && r.registrar) patch.registrar = r.registrar
    if (!Object.keys(patch).length) continue
    const { error } = await supabaseAdmin.from('email_domains').update(patch).eq('id', d.id)
    if (error) { failed.push(d.domain); continue }
    updated++
    await supabaseAdmin.from('email_audit').insert({ actor_id: null, actor_name: 'Daily check', action: 'updated', entity: 'email_domains', entity_id: d.id, before: { expiry_date: d.expiry_date, registrar: d.registrar }, after: patch, reason: 'Read from the public registration record (RDAP)' })
  }
  return { checked: doms?.length ?? 0, updated, failed }
}
