import { NextRequest, NextResponse } from 'next/server'
import { getSession } from '@/app/lib/access/session'
import { exchangeHubspotSocialCode, hubspotSocialRedirectUri, saveHubspotSocialConnection, verifyHubspotSocialState } from '@/app/lib/hubspot/social/auth'
import { hubspotMcp, isMcpError } from '@/app/lib/hubspot/social/mcp'
import { supabaseAdmin } from '@/app/lib/supabase'

/* GET /api/integrations/hubspot-social/callback — HubSpot redirects here after the person clicks Authorize. */
export async function GET(req: NextRequest) {
  const sp = req.nextUrl.searchParams
  const state = verifyHubspotSocialState(sp.get('state'))
  const back = (q: string) => {
    const path = state?.returnTo ?? '/admin/settings/integrations'
    return NextResponse.redirect(new URL(`${path}${path.includes('?') ? '&' : '?'}${q}`, req.url))
  }
  if (sp.get('error')) return back(`hubspot_error=${encodeURIComponent(sp.get('error')!)}`)
  const session = getSession(req)
  if (!session || !state || state.sid !== session.sid) return back('hubspot_error=invalid_state')
  const code = sp.get('code')
  if (!code) return back('hubspot_error=missing_code')

  const ex = await exchangeHubspotSocialCode(code, state.verifier, hubspotSocialRedirectUri(req))
  if (!ex) return back('hubspot_error=client_not_configured')
  if (!ex.ok || !ex.json.access_token) return back('hubspot_error=token_exchange_failed')
  if (!(await saveHubspotSocialConnection(session.sid, ex.json))) return back('hubspot_error=save_failed')

  // Best effort: record whose HubSpot account this is (shown on the Integrations page).
  try {
    const m = await hubspotMcp(session.sid)
    if (!isMcpError(m)) {
      const me = await m.call('get_user_details', {}) as { userInformation?: { email?: string } } | string
      const email = typeof me === 'object' ? me.userInformation?.email : undefined
      if (email) await supabaseAdmin.from('hubspot_social_connections').update({ hubspot_email: email }).eq('staff_id', session.sid)
    }
  } catch { /* cosmetic only */ }
  return back('hubspot_connected=1')
}
