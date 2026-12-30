import { NextRequest, NextResponse } from 'next/server'
import { domainSetup } from '@/app/lib/website-admin/site-setup-store'

/* GET /api/public/site-setup?host=worldaishow.com   Read by the domain's router Worker (worldaishow-router) every few minutes: which websites on this domain have the shared cookie banner switched on.
   Public on purpose: it holds folder names and a Tag Manager id, both visible on the websites anyway. */
export async function GET(req: NextRequest) {
  const host = (req.nextUrl.searchParams.get('host') ?? '').toLowerCase()
  try {
    const answer = await domainSetup(host)
    return answer ? NextResponse.json(answer, { headers: { 'Cache-Control': 'public, max-age=60' } }) : NextResponse.json({ error: 'Unknown website.' }, { status: 404 })
  } catch { return NextResponse.json({ error: 'Not available right now.' }, { status: 503, headers: { 'Cache-Control': 'no-store' } }) }
}
