import { Resolver } from 'node:dns/promises'
import { getGlobalSecret, getGlobalSecretStatus, setGlobalSecret } from '@/app/lib/integrations/global-secrets'
import { GODADDY_WRITE_SECRET_ID } from './godaddy'
import type { RecType } from './dns-fixes'

/* Reads and writes DNS records at the host that serves a domain's DNS. Two hosts are supported: GoDaddy (the 65 domains on GoDaddy nameservers) and Cloudflare
   (the main event sites). Anything else is "other": EventPilot can only tell a person what to change. Every function works on ONE record name + type and returns or
   sets the full list of values at that name, so a caller can carry other records over untouched. */
export type Host = 'godaddy' | 'cloudflare' | 'other'
export const CLOUDFLARE_SECRET_ID = 'cloudflare_dns_pat'
export const cloudflareStatus = () => getGlobalSecretStatus(CLOUDFLARE_SECRET_ID)
export const saveCloudflareToken = (t: string, staffId: string) => setGlobalSecret(CLOUDFLARE_SECRET_ID, 'Cloudflare DNS edit token (Email Senders)', t.trim(), staffId)

export async function detectHost(domain: string): Promise<Host> {
  const r = new Resolver({ timeout: 4000, tries: 2 }); r.setServers(['1.1.1.1', '8.8.8.8'])
  const ns = (await r.resolveNs(domain).catch(() => [] as string[])).map(n => n.toLowerCase())
  if (ns.some(n => n.endsWith('domaincontrol.com'))) return 'godaddy'
  if (ns.some(n => n.endsWith('cloudflare.com'))) return 'cloudflare'
  return 'other'
}
export async function hostReady(h: Host): Promise<boolean> {
  if (h === 'godaddy') return !!(await getGlobalSecret(GODADDY_WRITE_SECRET_ID))
  if (h === 'cloudflare') return !!(await getGlobalSecret(CLOUDFLARE_SECRET_ID))
  return false
}
const unquote = (s: string) => s.replace(/^"([\s\S]*)"$/, '$1')
export type Dns = { read: (type: RecType, name: string) => Promise<string[]>; write: (type: RecType, name: string, values: string[]) => Promise<void>; readMx: () => Promise<{ host: string; priority: number }[]>; writeMx: (host: string, priority: number) => Promise<void> }
const fail = (m: string): never => { throw new Error(m) }

async function godaddy(domain: string): Promise<Dns> {
  const t = await getGlobalSecret(GODADDY_WRITE_SECRET_ID) ?? fail('No GoDaddy write token saved.')
  const url = (type: RecType, name: string) => `https://api.godaddy.com/v1/domains/${domain}/records/${type}/${encodeURIComponent(name)}`
  const h = { Authorization: `Bearer ${t}`, Accept: 'application/json', 'Content-Type': 'application/json' }
  const call = async (u: string, init: RequestInit) => {
    const r = await fetch(u, { ...init, headers: h, signal: AbortSignal.timeout(25_000) }).catch(() => null)
    if (!r) return fail('Could not reach GoDaddy.')
    if (r.status === 401 || r.status === 403) fail(`GoDaddy refused the write token (${r.status}). It needs domains.dns:update, and the domain must be in the account that issued it.`)
    return r
  }
  return {
    read: async (type, name) => { const r = await call(url(type, name), {}); if (!r.ok) fail(`GoDaddy read failed (${r.status}).`); return ((await r.json()) as { data: string }[]).map(x => unquote(x.data)) },
    readMx: async () => { const r = await call(url('TXT' as RecType, '@').replace('/TXT/', '/MX/'), {}); if (!r.ok) return []; return ((await r.json()) as { data: string; priority?: number }[]).map(x => ({ host: x.data.replace(/\.$/, ''), priority: x.priority ?? 0 })) },
    writeMx: async (host, priority) => { const r = await call(url('TXT' as RecType, '@').replace('/TXT/', '/MX/'), { method: 'PUT', body: JSON.stringify([{ data: host, priority, ttl: 3600 }]) }); if (!r.ok) fail(`GoDaddy MX write failed (${r.status}): ${(await r.text()).slice(0, 160)}`) },
    write: async (type, name, values) => {
      if (!values.length) { const r = await call(url(type, name), { method: 'DELETE' }); if (!r.ok && r.status !== 404) fail(`GoDaddy delete failed (${r.status}).`); return }
      const r = await call(url(type, name), { method: 'PUT', body: JSON.stringify(values.map(data => ({ data, ttl: 3600 }))) })
      if (!r.ok) fail(`GoDaddy write failed (${r.status}): ${(await r.text()).slice(0, 160)}`)
    },
  }
}

async function cloudflare(domain: string): Promise<Dns> {
  const t = await getGlobalSecret(CLOUDFLARE_SECRET_ID) ?? fail('No Cloudflare token saved.')
  const h = { Authorization: `Bearer ${t}`, 'Content-Type': 'application/json' }
  const api = async (path: string, init: RequestInit = {}) => {
    const r = await fetch(`https://api.cloudflare.com/client/v4${path}`, { ...init, headers: h, signal: AbortSignal.timeout(25_000) }).catch(() => null)
    if (!r) return fail('Could not reach Cloudflare.')
    const j = await r.json().catch(() => ({})) as { success?: boolean; result?: unknown; errors?: { message: string }[] }
    if (!r.ok || j.success === false) fail(`Cloudflare: ${j.errors?.[0]?.message ?? r.status}`)
    return j.result as never
  }
  const zones = await api(`/zones?name=${domain}`) as { id: string }[]
  const zone = zones[0]?.id ?? fail(`${domain} is not a zone this Cloudflare token can see.`)
  const full = (name: string) => (name === '@' ? domain : `${name}.${domain}`)
  const list = async (type: RecType, name: string) => await api(`/zones/${zone}/dns_records?type=${type}&name=${encodeURIComponent(full(name))}&per_page=100`) as { id: string; content: string }[]
  return {
    read: async (type, name) => (await list(type, name)).map(r => unquote(r.content)),
    readMx: async () => (await api(`/zones/${zone}/dns_records?type=MX&name=${encodeURIComponent(domain)}&per_page=100`) as { content: string; priority: number }[]).map(r => ({ host: r.content.replace(/\.$/, ''), priority: r.priority })),
    writeMx: async (host, priority) => { await api(`/zones/${zone}/dns_records`, { method: 'POST', body: JSON.stringify({ type: 'MX', name: domain, content: host, priority, ttl: 1 }) }) },
    write: async (type, name, values) => {
      const cur = await list(type, name), have = new Map(cur.map(r => [unquote(r.content), r.id]))
      for (const [v, id] of have) if (!values.includes(v)) await api(`/zones/${zone}/dns_records/${id}`, { method: 'DELETE' })
      for (const v of values) if (!have.has(v)) await api(`/zones/${zone}/dns_records`, { method: 'POST', body: JSON.stringify({ type, name: full(name), content: v, ttl: 1 }) })
    },
  }
}
export async function dnsFor(domain: string, host: Host): Promise<Dns> {
  if (host === 'godaddy') return godaddy(domain)
  if (host === 'cloudflare') return cloudflare(domain)
  return fail('EventPilot cannot edit DNS at this domain\'s host; the change has to be made there by a person.')
}

/** Harmless check that a token is accepted (read calls only). */
export async function testCloudflare(): Promise<{ ok: boolean; message: string }> {
  const t = await getGlobalSecret(CLOUDFLARE_SECRET_ID)
  if (!t) return { ok: false, message: 'No Cloudflare token saved.' }
  const r = await fetch('https://api.cloudflare.com/client/v4/zones?per_page=50', { headers: { Authorization: `Bearer ${t}` }, signal: AbortSignal.timeout(20_000) }).catch(() => null)
  if (!r) return { ok: false, message: 'Could not reach Cloudflare.' }
  const j = await r.json().catch(() => ({})) as { success?: boolean; result?: { name: string }[]; errors?: { message: string }[] }
  if (!r.ok || !j.success) return { ok: false, message: `Cloudflare did not accept the token: ${j.errors?.[0]?.message ?? r.status}. Copy the token value shown once at creation.` }
  return { ok: true, message: `Cloudflare accepts the token and it can see ${j.result?.length ?? 0} zone${(j.result?.length ?? 0) === 1 ? '' : 's'}. (DNS edit rights are exercised only when a change is applied.)` }
}
