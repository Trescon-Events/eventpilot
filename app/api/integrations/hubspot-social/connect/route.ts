import { NextRequest, NextResponse } from 'next/server'
import { getSession } from '@/app/lib/access/session'
import { buildHubspotSocialAuthUrl, getHubspotSocialClient, hubspotSocialRedirectUri, safeReturnPath, startHubspotSocialAuth } from '@/app/lib/hubspot/social/auth'

/* GET /api/integrations/hubspot-social/connect?return=/path — any signed-in staff member connects THEIR OWN HubSpot account
   (a normal browser navigation, not fetch). HubSpot posts as the person who authorises. */
export async function GET(req: NextRequest) {
  const session = getSession(req)
  if (!session) return NextResponse.redirect(new URL('/login', req.url))
  const returnTo = safeReturnPath(req.nextUrl.searchParams.get('return'))
  const client = await getHubspotSocialClient()
  if (!client) return NextResponse.redirect(new URL(`${returnTo}${returnTo.includes('?') ? '&' : '?'}hubspot_error=client_not_configured`, req.url))
  const { state, challenge } = startHubspotSocialAuth(session.sid, returnTo)
  return NextResponse.redirect(buildHubspotSocialAuthUrl(client.clientId, hubspotSocialRedirectUri(req), state, challenge))
}
