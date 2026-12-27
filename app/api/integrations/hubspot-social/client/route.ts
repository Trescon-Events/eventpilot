import { NextRequest, NextResponse } from 'next/server'
import { getSession } from '@/app/lib/access/session'
import { requireAdmin } from '@/app/lib/access/require-admin'
import { getGlobalSecret, getGlobalSecretStatus, setGlobalSecret, GLOBAL_SECRET_IDS } from '@/app/lib/integrations/global-secrets'
import { hubspotSocialRedirectUri } from '@/app/lib/hubspot/social/auth'

/* GET  /api/integrations/hubspot-social/client — is the HubSpot MCP connector configured? (never returns the secret; the client ID is not secret)
   POST /api/integrations/hubspot-social/client { clientId, clientSecret } — paste once; stored AES-256-GCM encrypted. Admin only. */

export async function GET(req: NextRequest) {
  const denied = requireAdmin(req); if (denied) return denied
  const [id, secretStatus] = await Promise.all([getGlobalSecret(GLOBAL_SECRET_IDS.hubspotSocialClientId), getGlobalSecretStatus(GLOBAL_SECRET_IDS.hubspotSocialClientSecret)])
  return NextResponse.json({ configured: !!id && secretStatus.configured, clientId: id, updatedAt: secretStatus.updatedAt, updatedByName: secretStatus.updatedByName, redirectUri: hubspotSocialRedirectUri(req) })
}

export async function POST(req: NextRequest) {
  const denied = requireAdmin(req); if (denied) return denied
  const session = getSession(req)
  const body = await req.json().catch(() => null) as { clientId?: string; clientSecret?: string } | null
  const clientId = body?.clientId?.trim(), clientSecret = body?.clientSecret?.trim()
  if (!clientId || !clientSecret) return NextResponse.json({ error: 'Both the client ID and the client secret are required.' }, { status: 400 })
  if (!/^[0-9a-f-]{36}$/i.test(clientId)) return NextResponse.json({ error: 'That does not look like a HubSpot connector client ID (it is a 36-character ID with dashes).' }, { status: 400 })
  await setGlobalSecret(GLOBAL_SECRET_IDS.hubspotSocialClientId, 'HubSpot Social connector client ID', clientId, session?.sid ?? null)
  await setGlobalSecret(GLOBAL_SECRET_IDS.hubspotSocialClientSecret, 'HubSpot Social connector client secret', clientSecret, session?.sid ?? null)
  return NextResponse.json({ configured: true })
}
