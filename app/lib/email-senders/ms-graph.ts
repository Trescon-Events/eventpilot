import { getGlobalSecret, getGlobalSecretStatus, setGlobalSecret } from '@/app/lib/integrations/global-secrets'
import { supabaseAdmin } from '@/app/lib/supabase'
import { detectHost, dnsFor, hostReady } from './dns-providers'

/* Microsoft 365 domain automation (Phase B). Per tenant, an app registration with the APPLICATION permission Domain.ReadWrite.All (admin-consented once) lets EventPilot add a
   domain to the tenant, publish the ownership TXT record, verify it and, for a domain with no mail server yet, set the MX record. The tenant id, client id and client secret are
   pasted once in Domains > Settings and stored encrypted in the database (id msgraph_<tenant>); never an env var, never shown again. It cannot create mailboxes, read mail or
   change anything but domains. What Graph cannot do (switch DKIM signing on) stays a guided step. */
export const OUTREACH_TENANT = 'tresconoutreach'
export type MsConn = { tenantId: string; clientId: string; clientSecret: string }
export const msSecretId = (tenant: string) => `msgraph_${tenant}`
export const msStatus = (tenant: string) => getGlobalSecretStatus(msSecretId(tenant))
export async function saveMsConn(tenant: string, c: MsConn, staffId: string) { await setGlobalSecret(msSecretId(tenant), `Microsoft Graph domain automation (${tenant})`, JSON.stringify({ tenantId: c.tenantId.trim(), clientId: c.clientId.trim(), clientSecret: c.clientSecret.trim() }), staffId) }
async function conn(tenant: string): Promise<MsConn | null> { const raw = await getGlobalSecret(msSecretId(tenant)); try { const c = raw ? JSON.parse(raw) : null; return c?.tenantId && c.clientId && c.clientSecret ? c : null } catch { return null } }
export const msReady = async (tenant: string) => !!(await conn(tenant))

/** The ownership proof Microsoft wants: the TXT record from verificationDnsRecords. */
export function pickVerificationTxt(records: { recordType?: string; text?: string }[]): string | null { return records.find(r => /^txt$/i.test(r.recordType ?? '') && r.text)?.text ?? null }
/** The mail-routing record from serviceConfigurationRecords. */
export function pickMx(records: { recordType?: string; mailExchange?: string; preference?: number }[]): { host: string; priority: number } | null {
  const r = records.find(x => /^mx$/i.test(x.recordType ?? '') && x.mailExchange); return r ? { host: r.mailExchange!.replace(/\.$/, ''), priority: r.preference ?? 0 } : null
}
async function token(c: MsConn): Promise<string> {
  const r = await fetch(`https://login.microsoftonline.com/${encodeURIComponent(c.tenantId)}/oauth2/v2.0/token`, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ client_id: c.clientId, client_secret: c.clientSecret, scope: 'https://graph.microsoft.com/.default', grant_type: 'client_credentials' }), signal: AbortSignal.timeout(20_000) }).catch(() => null)
  if (!r) throw new Error('Could not reach Microsoft.')
  const j = await r.json().catch(() => ({})) as { access_token?: string; error_description?: string }
  if (!r.ok || !j.access_token) throw new Error(`Microsoft refused the app credentials: ${(j.error_description ?? r.status + '').split('\n')[0].slice(0, 160)}`)
  return j.access_token
}
async function graph(c: MsConn, method: string, path: string, body?: object): Promise<{ status: number; json: Record<string, unknown> }> {
  const r = await fetch(`https://graph.microsoft.com/v1.0${path}`, { method, headers: { Authorization: `Bearer ${await token(c)}`, 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(30_000) }).catch(() => null)
  if (!r) throw new Error('Could not reach Microsoft Graph.')
  return { status: r.status, json: (await r.json().catch(() => ({}))) as Record<string, unknown> }
}
export async function testMs(tenant: string): Promise<{ ok: boolean; message: string }> {
  const c = await conn(tenant); if (!c) return { ok: false, message: 'Not connected yet.' }
  try {
    const r = await graph(c, 'GET', '/domains?$top=1')
    if (r.status === 200) return { ok: true, message: 'Microsoft accepts the app and it can read this tenant\'s domains. (Adding a domain is only exercised when you onboard one.)' }
    if (r.status === 403) return { ok: false, message: 'The app is accepted but lacks permission: add the Microsoft Graph APPLICATION permission Domain.ReadWrite.All and click "Grant admin consent".' }
    return { ok: false, message: `Microsoft Graph answered ${r.status}.` }
  } catch (e) { return { ok: false, message: e instanceof Error ? e.message : 'Failed' } }
}

export type MsAddResult = { ok: boolean; verified: boolean; message: string }
/** Add `domain` to the tenant, prove ownership through DNS, verify, and (only if the domain has no mail server yet) set MX. Safe to repeat: every step first checks what already exists. */
export async function addDomainToTenant(d: { id: string; domain: string }, tenant: { id: string; name: string }): Promise<MsAddResult> {
  const c = await conn(tenant.name); if (!c) return { ok: false, verified: false, message: 'Microsoft is not connected for this tenant (Domains > Settings).' }
  const host = await detectHost(d.domain)
  if (host === 'other' || !(await hostReady(host))) return { ok: false, verified: false, message: 'EventPilot cannot edit this domain\'s DNS yet (token not saved, or DNS is hosted elsewhere).' }
  try {
    const dns = await dnsFor(d.domain, host)
    let cur = await graph(c, 'GET', `/domains/${d.domain}`)
    if (cur.status === 404) { const made = await graph(c, 'POST', '/domains', { id: d.domain }); if (made.status >= 300) return { ok: false, verified: false, message: `Microsoft would not add the domain: ${String((made.json.error as { message?: string })?.message ?? made.status).slice(0, 160)}` }; cur = made }
    let verified = cur.json.isVerified === true
    if (!verified) {
      const rec = await graph(c, 'GET', `/domains/${d.domain}/verificationDnsRecords`)
      const txt = pickVerificationTxt(((rec.json.value ?? []) as { recordType?: string; text?: string }[]))
      if (!txt) return { ok: false, verified: false, message: 'Microsoft did not give an ownership record. It may already belong to another tenant.' }
      const have = await dns.read('TXT', '@'); if (!have.includes(txt)) await dns.write('TXT', '@', [...have, txt])
      for (let i = 0; i < 3 && !verified; i++) { if (i) await new Promise(r => setTimeout(r, 8000)); verified = (await graph(c, 'POST', `/domains/${d.domain}/verify`)).status < 300 }
    }
    if (!verified) return { ok: true, verified: false, message: 'The ownership record is published; Microsoft has not seen it yet. Click again in a few minutes.' }
    await supabaseAdmin.from('email_domains').update({ tenant_id: tenant.id }).eq('id', d.id).is('tenant_id', null)
    let mx = ''
    if (!(await dns.readMx()).length) {
      const m = pickMx(((await graph(c, 'GET', `/domains/${d.domain}/serviceConfigurationRecords`)).json.value ?? []) as { recordType?: string; mailExchange?: string; preference?: number }[])
      if (m) { await dns.writeMx(m.host, m.priority); mx = ' Mail routing (MX) set.' }
    } else mx = ' An MX record already exists and was left alone.'
    return { ok: true, verified: true, message: `Added to the ${tenant.name} tenant and verified.${mx}` }
  } catch (e) { return { ok: false, verified: false, message: e instanceof Error ? e.message : 'Failed' } }
}
