import { NextRequest, NextResponse } from 'next/server'
import { randomBytes } from 'node:crypto'
import { gateDomainsApi } from '@/app/lib/email-senders/access'
import { googleAuthUrl, GOOGLE_REDIRECT } from '@/app/lib/email-senders/google'

/* GET -> sends an admin to Google's consent screen. A random state is kept in a short-lived cookie and checked on the way back. */
export async function GET(req: NextRequest) {
  const g = await gateDomainsApi(req, 'admin'); if (g instanceof NextResponse) return g
  const state = randomBytes(24).toString('hex'), url = await googleAuthUrl(state)
  if (!url) return NextResponse.redirect(new URL('/admin/domains/settings?google=noclient', new URL(GOOGLE_REDIRECT).origin))
  const res = NextResponse.redirect(url)
  res.cookies.set('ep_google_state', state, { httpOnly: true, secure: true, sameSite: 'lax', maxAge: 600, path: '/api/marketing/email-senders/google' })
  return res
}
