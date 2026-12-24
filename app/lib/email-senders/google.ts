import { getGlobalSecret, getGlobalSecretStatus, setGlobalSecret } from '@/app/lib/integrations/global-secrets'
import { supabaseAdmin } from '@/app/lib/supabase'
import { detectHost, dnsFor, hostReady } from './dns-providers'

/* Google Postmaster Tools (Phase C), through the Postmaster Tools API v2. One person signs in with Google ONCE (the account that owns the Postmaster domains); the refresh token is stored
   encrypted (global_integration_secrets, id google_oauth) with the OAuth client id and secret pasted in Domains > Settings. After that EventPilot can add a domain to Postmaster, publish
   the TXT proof, verify it, and read each domain's spam rate, authentication rate, delivery-error rate and compliance status daily. Google's old High/Medium/Low/Bad domain rating no
   longer exists in v2, so it is not available to automate. */
export const GOOGLE_SECRET_ID = 'google_oauth'
export const GOOGLE_REDIRECT = 'https://eventpilot.tresconglobal.com/api/marketing/email-senders/google/callback'
export const GOOGLE_SCOPES = ['https://www.googleapis.com/auth/postmaster.domain', 'https://www.googleapis.com/auth/postmaster.traffic.readonly']
type G = { clientId?: string; clientSecret?: string; refreshToken?: string; email?: string }
async function load(): Promise<G> { try { return JSON.parse((await getGlobalSecret(GOOGLE_SECRET_ID)) ?? '{}') } catch { return {} } }
async function save(g: G, by: string | null) { await setGlobalSecret(GOOGLE_SECRET_ID, 'Google Postmaster OAuth (Email Senders / Domains)', JSON.stringify(g), by) }
export async function googleStatus() { const g = await load(); const s = await getGlobalSecretStatus(GOOGLE_SECRET_ID); return { hasClient: !!(g.clientId && g.clientSecret), connected: !!g.refreshToken, updatedAt: s.updatedAt } }
export const googleReady = async () => !!(await load()).refreshToken
export async function saveGoogleClient(clientId: string, clientSecret: string, by: string) { const g = await load(); await save({ ...g, clientId: clientId.trim(), clientSecret: clientSecret.trim(), refreshToken: g.clientId === clientId.trim() ? g.refreshToken : undefined }, by) }
export async function googleAuthUrl(state: string): Promise<string | null> {
  const g = await load(); if (!g.clientId) return null
  return `https://accounts.google.com/o/oauth2/v2/auth?${new URLSearchParams({ client_id: g.clientId, redirect_uri: GOOGLE_REDIRECT, response_type: 'code', scope: GOOGLE_SCOPES.join(' '), access_type: 'offline', prompt: 'consent', state })}`
}
export async function googleExchange(code: string, by: string): Promise<{ ok: boolean; message: string }> {
  const g = await load(); if (!g.clientId || !g.clientSecret) return { ok: false, message: 'Save the OAuth client id and secret first.' }
  const r = await fetch('https://oauth2.googleapis.com/token', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ code, client_id: g.clientId, client_secret: g.clientSecret, redirect_uri: GOOGLE_REDIRECT, grant_type: 'authorization_code' }), signal: AbortSignal.timeout(20_000) }).catch(() => null)
  const j = (await r?.json().catch(() => ({}))) as { refresh_token?: string; error_description?: string } | undefined
  if (!r?.ok || !j?.refresh_token) return { ok: false, message: `Google did not return access: ${j?.error_description ?? r?.status ?? 'no answer'}. Remove EventPilot at myaccount.google.com/permissions and connect again.` }
  await save({ ...g, refreshToken: j.refresh_token }, by); return { ok: true, message: 'Google connected.' }
}
async function access(): Promise<string> {
  const g = await load(); if (!g.refreshToken || !g.clientId || !g.clientSecret) throw new Error('Google is not connected (Domains > Settings).')
  const r = await fetch('https://oauth2.googleapis.com/token', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ client_id: g.clientId, client_secret: g.clientSecret, refresh_token: g.refreshToken, grant_type: 'refresh_token' }), signal: AbortSignal.timeout(20_000) }).catch(() => null)
  const j = (await r?.json().catch(() => ({}))) as { access_token?: string; error?: string } | undefined
  if (!r?.ok || !j?.access_token) throw new Error(`Google refused the saved sign-in (${j?.error ?? r?.status}). Connect again in Domains > Settings.`)
  return j.access_token
}
async function pm(method: string, path: string, body?: object): Promise<{ status: number; json: Record<string, unknown> }> {
  const r = await fetch(`https://gmailpostmastertools.googleapis.com/v2/${path}`, { method, headers: { Authorization: `Bearer ${await access()}`, 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(30_000) }).catch(() => null)
  if (!r) throw new Error('Could not reach Google.')
  return { status: r.status, json: (await r.json().catch(() => ({}))) as Record<string, unknown> }
}
export async function testGoogle(): Promise<{ ok: boolean; message: string }> {
  try { const r = await pm('GET', 'domains?pageSize=1'); return r.status === 200 ? { ok: true, message: 'Google accepts the sign-in and Postmaster Tools is reachable.' } : { ok: false, message: r.status === 403 ? 'Google refused: enable the "Gmail Postmaster Tools API" in the Google Cloud project, then connect again.' : `Google answered ${r.status}.` } } catch (e) { return { ok: false, message: e instanceof Error ? e.message : 'Failed' } }
}
export type PmState = 'verified' | 'pending' | 'none'
export async function pmState(domain: string): Promise<PmState> {
  const r = await pm('GET', `domains/${domain}`); if (r.status === 404 || r.status === 403) return 'none'
  return r.json.verificationState === 'VERIFIED' ? 'verified' : 'pending'
}
/** Add the domain to Postmaster Tools, publish its TXT proof through our DNS access, and verify. Safe to repeat. */
export async function pmEnroll(domain: string): Promise<{ ok: boolean; message: string }> {
  try {
    if ((await pmState(domain)) === 'verified') return { ok: true, message: 'Already verified in Postmaster Tools.' }
    const host = await detectHost(domain)
    if (host === 'other' || !(await hostReady(host))) return { ok: false, message: 'EventPilot cannot edit this domain\'s DNS yet, so it cannot publish the Google proof.' }
    const made = await pm('POST', 'domains', { domainId: domain }); if (made.status >= 300 && made.status !== 409) return { ok: false, message: `Postmaster would not add the domain (${made.status}).` }
    const tok = await pm('GET', `domains/${domain}/verificationToken?verificationMethod=TXT`)
    const token = typeof tok.json.token === 'string' ? tok.json.token : null; if (!token) return { ok: false, message: 'Google did not give a verification token.' }
    const dns = await dnsFor(domain, host), have = await dns.read('TXT', '@'); if (!have.includes(token)) await dns.write('TXT', '@', [...have, token])
    let ok = false; for (let i = 0; i < 3 && !ok; i++) { if (i) await new Promise(r => setTimeout(r, 8000)); ok = (await pm('POST', `domains/${domain}:verify`, { verificationMethod: 'TXT' })).status < 300 }
    return ok ? { ok: true, message: 'Added to Postmaster Tools and verified.' } : { ok: true, message: 'The Google proof is published; Google has not seen it yet. Click again in a few minutes.' }
  } catch (e) { return { ok: false, message: e instanceof Error ? e.message : 'Failed' } }
}

export type PmStats = { spam?: number; auth?: number; deliveryError?: number }
/** Reads the three numbers out of a domainStats:query answer (OVERALL granularity gives one row per metric). */
export function parseStats(resp: { domainStats?: { metric?: string; value?: { doubleValue?: number; floatValue?: number; intValue?: string } }[] }): PmStats {
  const out: PmStats = {}
  for (const s of resp.domainStats ?? []) { const v = s.value?.doubleValue ?? s.value?.floatValue ?? (s.value?.intValue !== undefined ? Number(s.value.intValue) : undefined); if (v === undefined || Number.isNaN(v)) continue; if (s.metric === 'spam') out.spam = v; else if (s.metric === 'auth') out.auth = v; else if (s.metric === 'delivery_error') out.deliveryError = v }
  return out
}
const dt = (d: Date) => ({ year: d.getUTCFullYear(), month: d.getUTCMonth() + 1, day: d.getUTCDate() })
export async function pmStats(domain: string, now = new Date()): Promise<PmStats> {
  const r = await pm('POST', `domains/${domain}/domainStats:query`, { aggregationGranularity: 'OVERALL', timeQuery: { dateRanges: { dateRanges: [{ start: dt(new Date(now.getTime() - 8 * 86_400_000)), end: dt(new Date(now.getTime() - 86_400_000)) }] } }, metricDefinitions: [{ name: 'spam', baseMetric: { standardMetric: 'SPAM_RATE' } }, { name: 'auth', baseMetric: { standardMetric: 'AUTH_SUCCESS_RATE' } }, { name: 'delivery_error', baseMetric: { standardMetric: 'DELIVERY_ERROR_RATE' } }] })
  return r.status === 200 ? parseStats(r.json as never) : {}      // Google reports nothing until the domain sends enough mail to Gmail: that is normal
}
/** Daily: for every sending domain verified in Postmaster, store the latest numbers (email_reputation_readings, source 'postmaster'). */
export async function syncPostmaster(): Promise<{ skipped?: string; domains?: number; stored?: number }> {
  if (!(await googleReady())) return { skipped: 'Google is not connected' }
  const { data: doms } = await supabaseAdmin.from('email_domains').select('id, domain').eq('tracking', 'sending').neq('lifecycle', 'retired')
  let stored = 0, n = 0
  for (const d of doms ?? []) {
    try {
      if ((await pmState(d.domain)) !== 'verified') continue; n++
      const s = await pmStats(d.domain)
      const rows = [['spam_rate', s.spam], ['auth_success_rate', s.auth], ['delivery_error_rate', s.deliveryError]].filter(([, v]) => typeof v === 'number').map(([metric, v]) => ({ domain_id: d.id, source: 'postmaster', metric, value: String(v) }))
      if (rows.length) { await supabaseAdmin.from('email_reputation_readings').insert(rows); stored += rows.length }
    } catch { /* one domain failing must not stop the rest */ }
  }
  return { domains: n, stored }
}
