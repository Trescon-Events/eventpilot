import { NextRequest, NextResponse } from 'next/server'
import { getSession } from '@/app/lib/access/session'
import { requireAdmin } from '@/app/lib/access/require-admin'
import { buildAdsAuthUrl, getAdsClient, signAdsState, adsRedirectUri } from '@/app/lib/google-ads/oauth'

/* GET /api/admin/google-ads/connect — starts Google consent (a normal browser navigation). Admin only. */
export async function GET(req: NextRequest) {
  const denied = requireAdmin(req); if (denied) return denied
  const session = getSession(req)!
  const client = await getAdsClient()
  const back = (q: string) => NextResponse.redirect(new URL(`/admin?ads_error=${q}`, req.url))
  if (!client) return back('client_not_configured')
  return NextResponse.redirect(buildAdsAuthUrl(client.clientId, adsRedirectUri(req), signAdsState(session.sid)))
}
