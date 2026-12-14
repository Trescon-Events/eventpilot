import type { NextRequest } from 'next/server'
import { getGlobalSecret, GLOBAL_SECRET_IDS } from '@/app/lib/integrations/global-secrets'
export { signYoutubeState as signAdsState, verifyYoutubeState as verifyAdsState } from '@/app/lib/youtube/oauth'

/* Google Ads connection (read-only reporting). One grant, made by the Google login that owns the manager account (digital@tresconglobal.com).
   The OAuth client MUST belong to the Cloud project that holds the Google Ads API access level (dfs-daily-summary), because access is granted per project since Sept 2026.
   Scope is `adwords` (Google offers no read-only variant); read-only is enforced by this app only ever sending reporting (search) requests. */

export const ADS_SCOPES = ['https://www.googleapis.com/auth/adwords', 'https://www.googleapis.com/auth/userinfo.email'].join(' ')
export const ADS_API_VERSION = 'v26'
/** The manager account the reports go through (Trescon, 858-813-1591). */
export const ADS_LOGIN_CUSTOMER_ID = '8588131591'

export async function getAdsClient(): Promise<{ clientId: string; clientSecret: string } | null> {
  const [clientId, clientSecret] = await Promise.all([getGlobalSecret(GLOBAL_SECRET_IDS.googleAdsOauthClientId), getGlobalSecret(GLOBAL_SECRET_IDS.googleAdsOauthClientSecret)])
  return clientId && clientSecret ? { clientId, clientSecret } : null
}

export function adsRedirectUri(req: NextRequest): string {
  const host = req.headers.get('host') ?? ''
  const base = host.startsWith('localhost') || host.startsWith('127.0.0.1') ? `http://${host}` : (process.env.NEXT_PUBLIC_SITE_URL || 'https://eventpilot.tresconglobal.com')
  return `${base}/api/admin/google-ads/callback`
}

export function buildAdsAuthUrl(clientId: string, redirectUri: string, state: string): string {
  const q = new URLSearchParams({ client_id: clientId, redirect_uri: redirectUri, response_type: 'code', scope: ADS_SCOPES, access_type: 'offline', prompt: 'consent select_account', include_granted_scopes: 'false', state })
  return `https://accounts.google.com/o/oauth2/v2/auth?${q}`
}
