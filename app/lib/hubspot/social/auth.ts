import crypto from 'crypto'
import type { NextRequest } from 'next/server'
import { supabaseAdmin } from '@/app/lib/supabase'
import { encryptToken, decryptToken } from '@/app/lib/security/token-crypto'
import { getGlobalSecret, GLOBAL_SECRET_IDS } from '@/app/lib/integrations/global-secrets'

/* HubSpot Social publishing — sign-in layer (replaces Postiz).
   HubSpot has no public API for social posting, so EventPilot talks to HubSpot's MCP server (https://mcp.hubspot.com) with
   OAuth 2.1 + PKCE. HubSpot posts AS the person who authorised, so every poster connects once and EventPilot stores that
   person's refresh token (AES-256-GCM, table hubspot_social_connections). The connector's client ID/secret are pasted once in
   Admin → Global Integrations and stored encrypted in the DB — no Railway env var. Unattended sign-in (client_credentials)
   is refused by HubSpot, so a lapsed sign-in must show a "Reconnect HubSpot" prompt rather than failing silently. */

export const HUBSPOT_MCP_URL = 'https://mcp.hubspot.com/'
const AUTHORIZE_URL = 'https://mcp.hubspot.com/oauth/authorize/user'
const TOKEN_URL = 'https://mcp.hubspot.com/oauth/v3/token'

export async function getHubspotSocialClient(): Promise<{ clientId: string; clientSecret: string } | null> {
  const [clientId, clientSecret] = await Promise.all([
    getGlobalSecret(GLOBAL_SECRET_IDS.hubspotSocialClientId),
    getGlobalSecret(GLOBAL_SECRET_IDS.hubspotSocialClientSecret),
  ])
  return clientId && clientSecret ? { clientId, clientSecret } : null
}

/** The exact redirect URL to register on the HubSpot MCP connector. Localhost when running locally, the live site otherwise. */
export function hubspotSocialRedirectUri(req: NextRequest): string {
  const host = req.headers.get('host') ?? ''
  const base = host.startsWith('localhost') || host.startsWith('127.0.0.1')
    ? `http://${host}`
    : (process.env.NEXT_PUBLIC_SITE_URL || 'https://eventpilot.tresconglobal.com')
  return `${base}/api/integrations/hubspot-social/callback`
}

// ── signed state: CSRF + who started the flow + PKCE verifier + where to return to ──
function stateKey(): Buffer {
  const hex = process.env.OAUTH_TOKEN_ENCRYPTION_KEY
  if (!hex) throw new Error('OAUTH_TOKEN_ENCRYPTION_KEY not configured')
  return Buffer.from(hex, 'hex')
}

/** Only same-site relative paths are allowed as a return target (no open redirect). */
export function safeReturnPath(p: string | null | undefined): string {
  return p && /^\/(?!\/)[\w\-./?=&%[\]]*$/.test(p) ? p : '/admin/settings/integrations'
}

export function startHubspotSocialAuth(sid: string, returnTo: string): { verifier: string; state: string; challenge: string } {
  const verifier = crypto.randomBytes(48).toString('base64url')
  const challenge = crypto.createHash('sha256').update(verifier).digest('base64url')
  const payload = Buffer.from(JSON.stringify({ sid, v: verifier, r: safeReturnPath(returnTo), ts: Date.now(), n: crypto.randomBytes(8).toString('hex') })).toString('base64url')
  const sig = crypto.createHmac('sha256', stateKey()).update(payload).digest('base64url')
  return { verifier, challenge, state: `${payload}.${sig}` }
}

export function verifyHubspotSocialState(state: string | null): { sid: string; verifier: string; returnTo: string } | null {
  if (!state) return null
  const [payload, sig] = state.split('.')
  if (!payload || !sig) return null
  const expected = crypto.createHmac('sha256', stateKey()).update(payload).digest('base64url')
  const a = Buffer.from(sig), b = Buffer.from(expected)
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null
  try {
    const p = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as { sid: string; v: string; r: string; ts: number }
    if (!p.sid || !p.v || Date.now() - p.ts > 10 * 60 * 1000) return null
    return { sid: p.sid, verifier: p.v, returnTo: safeReturnPath(p.r) }
  } catch { return null }
}

export function buildHubspotSocialAuthUrl(clientId: string, redirectUri: string, state: string, challenge: string): string {
  const q = new URLSearchParams({ response_type: 'code', client_id: clientId, redirect_uri: redirectUri, state, code_challenge: challenge, code_challenge_method: 'S256' })
  return `${AUTHORIZE_URL}?${q}`
}

type TokenResponse = { access_token?: string; refresh_token?: string; expires_in?: number; hub_id?: number; user_id?: number; scopes?: string | string[]; error?: string }

async function tokenCall(client: { clientId: string; clientSecret: string }, params: Record<string, string>): Promise<{ ok: boolean; json: TokenResponse }> {
  const res = await fetch(TOKEN_URL, {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: client.clientId, client_secret: client.clientSecret, ...params }),
  })
  return { ok: res.ok, json: await res.json().catch(() => ({})) as TokenResponse }
}

export async function exchangeHubspotSocialCode(code: string, verifier: string, redirectUri: string) {
  const client = await getHubspotSocialClient()
  if (!client) return null
  return tokenCall(client, { grant_type: 'authorization_code', code, code_verifier: verifier, redirect_uri: redirectUri })
}

export type HubspotSocialConnection = { id: string; staff_id: string; hub_id: number | null; hubspot_user_id: number | null; hubspot_email: string | null; status: 'active' | 'needs_reconnect'; connected_at: string }

/** Saves (or replaces) a staff member's connection from a token response. */
export async function saveHubspotSocialConnection(staffId: string, t: TokenResponse): Promise<boolean> {
  if (!t.access_token || !t.refresh_token) return false
  const scopes = Array.isArray(t.scopes) ? t.scopes.join(' ') : (t.scopes ?? null)
  const { error } = await supabaseAdmin.from('hubspot_social_connections').upsert({
    staff_id: staffId, hub_id: t.hub_id ?? null, hubspot_user_id: t.user_id ?? null,
    encrypted_refresh_token: encryptToken(t.refresh_token), encrypted_access_token: encryptToken(t.access_token),
    access_expires_at: new Date(Date.now() + (t.expires_in ?? 1800) * 1000).toISOString(),
    scopes, status: 'active', updated_at: new Date().toISOString(),
  }, { onConflict: 'staff_id' })
  return !error
}

/** A usable access token for a staff member, or a reason it is not available. Refreshes (and stores the rotated refresh token)
    when the cached one is about to expire; marks the connection needs_reconnect if HubSpot has revoked it. */
export async function getHubspotSocialAccessToken(staffId: string): Promise<{ token: string } | { error: 'not_connected' | 'needs_reconnect' | 'client_not_configured' | 'refresh_failed' }> {
  const { data: c } = await supabaseAdmin.from('hubspot_social_connections')
    .select('id, status, encrypted_refresh_token, encrypted_access_token, access_expires_at').eq('staff_id', staffId).maybeSingle()
  if (!c) return { error: 'not_connected' }
  if (c.status === 'needs_reconnect') return { error: 'needs_reconnect' }
  if (c.encrypted_access_token && c.access_expires_at && new Date(c.access_expires_at).getTime() - Date.now() > 120_000) {
    try { return { token: decryptToken(c.encrypted_access_token) } } catch { /* fall through to a refresh */ }
  }
  const client = await getHubspotSocialClient()
  if (!client) return { error: 'client_not_configured' }
  let refresh: string
  try { refresh = decryptToken(c.encrypted_refresh_token) } catch { return { error: 'needs_reconnect' } }
  const { ok, json } = await tokenCall(client, { grant_type: 'refresh_token', refresh_token: refresh })
  if (!ok || !json.access_token) {
    if (json.error === 'invalid_grant' || json.error === 'invalid_token') {
      await supabaseAdmin.from('hubspot_social_connections').update({ status: 'needs_reconnect', updated_at: new Date().toISOString() }).eq('id', c.id)
      return { error: 'needs_reconnect' }
    }
    return { error: 'refresh_failed' }
  }
  // HubSpot rotates the refresh token; only overwrite if nobody else refreshed first (compare-and-set on the old value).
  await supabaseAdmin.from('hubspot_social_connections').update({
    encrypted_refresh_token: json.refresh_token ? encryptToken(json.refresh_token) : c.encrypted_refresh_token,
    encrypted_access_token: encryptToken(json.access_token),
    access_expires_at: new Date(Date.now() + (json.expires_in ?? 1800) * 1000).toISOString(), updated_at: new Date().toISOString(),
  }).eq('id', c.id).eq('encrypted_refresh_token', c.encrypted_refresh_token)
  return { token: json.access_token }
}
