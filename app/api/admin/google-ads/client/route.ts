import { NextRequest, NextResponse } from 'next/server'
import { getSession } from '@/app/lib/access/session'
import { requireAdmin } from '@/app/lib/access/require-admin'
import { getGlobalSecret, getGlobalSecretStatus, setGlobalSecret, GLOBAL_SECRET_IDS } from '@/app/lib/integrations/global-secrets'
import { adsRedirectUri } from '@/app/lib/google-ads/oauth'

/* GET  /api/admin/google-ads/client — is the OAuth client set and is the Google Ads grant made? (never returns secrets)
   POST /api/admin/google-ads/client { clientId, clientSecret } — paste once; stored AES-256-GCM encrypted. Admin only. */
export async function GET(req: NextRequest) {
  const denied = requireAdmin(req); if (denied) return denied
  const [id, sec, tok] = await Promise.all([getGlobalSecret(GLOBAL_SECRET_IDS.googleAdsOauthClientId), getGlobalSecretStatus(GLOBAL_SECRET_IDS.googleAdsOauthClientSecret), getGlobalSecretStatus(GLOBAL_SECRET_IDS.googleAdsRefreshToken)])
  return NextResponse.json({ clientConfigured: !!id && sec.configured, connected: tok.configured, connectedAt: tok.updatedAt, redirectUri: adsRedirectUri(req) })
}
export async function POST(req: NextRequest) {
  const denied = requireAdmin(req); if (denied) return denied
  const session = getSession(req)
  const b = await req.json().catch(() => null) as { clientId?: string; clientSecret?: string } | null
  const clientId = b?.clientId?.trim(), clientSecret = b?.clientSecret?.trim()
  if (!clientId || !clientSecret) return NextResponse.json({ error: 'Both the client ID and the client secret are required.' }, { status: 400 })
  if (!clientId.endsWith('.apps.googleusercontent.com')) return NextResponse.json({ error: 'That does not look like a Google OAuth client ID (it ends in .apps.googleusercontent.com).' }, { status: 400 })
  await setGlobalSecret(GLOBAL_SECRET_IDS.googleAdsOauthClientId, 'Google Ads OAuth client ID', clientId, session?.sid ?? null)
  await setGlobalSecret(GLOBAL_SECRET_IDS.googleAdsOauthClientSecret, 'Google Ads OAuth client secret', clientSecret, session?.sid ?? null)
  return NextResponse.json({ clientConfigured: true })
}
