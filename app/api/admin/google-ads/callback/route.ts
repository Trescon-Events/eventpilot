import { NextRequest, NextResponse } from 'next/server'
import { getSession } from '@/app/lib/access/session'
import { getAdsClient, verifyAdsState, adsRedirectUri } from '@/app/lib/google-ads/oauth'
import { setGlobalSecret, GLOBAL_SECRET_IDS } from '@/app/lib/integrations/global-secrets'

/* GET /api/admin/google-ads/callback — Google redirects here. Exchanges the code and stores the refresh token encrypted (global secret). The token is never shown. */
export async function GET(req: NextRequest) {
  const sp = req.nextUrl.searchParams
  const back = (q: string) => NextResponse.redirect(new URL(`/admin?${q}`, req.url))
  if (sp.get('error')) return back(`ads_error=${encodeURIComponent(sp.get('error')!)}`)
  const session = getSession(req)
  const state = verifyAdsState(sp.get('state'))
  if (!session?.adm || !state || state.sid !== session.sid) return back('ads_error=invalid_state')
  const code = sp.get('code'), client = await getAdsClient()
  if (!code || !client) return back('ads_error=missing_code')
  const r = await fetch('https://oauth2.googleapis.com/token', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ code, client_id: client.clientId, client_secret: client.clientSecret, redirect_uri: adsRedirectUri(req), grant_type: 'authorization_code' }) })
  const t = await r.json().catch(() => ({})) as { access_token?: string; refresh_token?: string; scope?: string }
  if (!r.ok || !t.access_token) return back('ads_error=token_exchange_failed')
  if (!(t.scope ?? '').includes('adwords')) return back('ads_error=ads_permission_not_granted')
  if (!t.refresh_token) return back('ads_error=no_refresh_token')
  const me = await fetch('https://www.googleapis.com/oauth2/v3/userinfo', { headers: { Authorization: `Bearer ${t.access_token}` } }).then(x => x.json()).catch(() => ({})) as { email?: string }
  await setGlobalSecret(GLOBAL_SECRET_IDS.googleAdsRefreshToken, `Google Ads grant (${me.email ?? 'unknown login'})`, t.refresh_token, session.sid)
  return back('ads_connected=1')
}
