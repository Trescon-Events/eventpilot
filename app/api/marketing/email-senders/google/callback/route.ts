import { NextRequest, NextResponse } from 'next/server'
import { gateDomainsApi } from '@/app/lib/email-senders/access'
import { googleExchange, GOOGLE_REDIRECT } from '@/app/lib/email-senders/google'
import { writeAudit } from '@/app/lib/email-senders/audit'

/* GET -> Google sends the admin back here with a one-time code. Checks the state cookie and the admin session, stores the refresh token (encrypted), and returns to Domains > Settings. Redirects use the public site address, never req.url (behind the host it reads as localhost). */
export async function GET(req: NextRequest) {
  const g = await gateDomainsApi(req, 'admin'); if (g instanceof NextResponse) return g
  const back = (q: string) => { const r = NextResponse.redirect(new URL(`/admin/domains/settings?google=${q}`, new URL(GOOGLE_REDIRECT).origin)); r.cookies.delete('ep_google_state'); return r }
  const state = req.nextUrl.searchParams.get('state'), code = req.nextUrl.searchParams.get('code')
  if (!code || !state || state !== req.cookies.get('ep_google_state')?.value) return back('denied')
  const r = await googleExchange(code, g.session.sid)
  if (r.ok) await writeAudit(g.session, { action: 'google_connected', entity: 'integration', entityId: 'google_oauth' })
  return back(r.ok ? 'ok' : 'failed')
}
