import { NextRequest, NextResponse } from 'next/server'
import { getSession } from '@/app/lib/access/session'
import { websiteRole } from '@/app/lib/website-admin/access'
import { logWebsiteAudit } from '@/app/lib/website-admin/audit'
import { lastAudit, runAudit } from '@/app/lib/website-admin/seo-audit'

/* The event-site audit (SEO tab).
   GET  ?event_id=X  -> the last saved result, or {report: null}.
   POST {event_id}   -> runs it now (up to about 70 seconds) and saves the result. Reads the website only; nothing on it is changed.
   "Fine as it is" uses ../content-accepted with rule_key 'seo:<check>'. Anyone with Website Admin access for the event may use it. */
export const maxDuration = 120
const ID = /^[0-9a-f-]{36}$/i

export async function GET(req: NextRequest) {
  const eventId = req.nextUrl.searchParams.get('event_id') ?? ''
  if (!ID.test(eventId)) return NextResponse.json({ error: 'event_id required' }, { status: 400 })
  if (!(await websiteRole(getSession(req), eventId))) return NextResponse.json({ error: 'Not authorized.' }, { status: 403 })
  try { return NextResponse.json({ report: await lastAudit(eventId) }) } catch { return NextResponse.json({ error: 'The last check could not be loaded.' }, { status: 500 }) }
}

export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => null) as { event_id?: string } | null
  const eventId = body?.event_id ?? ''
  if (!ID.test(eventId)) return NextResponse.json({ error: 'event_id required' }, { status: 400 })
  if (!(await websiteRole(getSession(req), eventId))) return NextResponse.json({ error: 'Not authorized.' }, { status: 403 })
  try {
    const r = await runAudit(eventId)
    if ('error' in r) return NextResponse.json(r, { status: 409 })
    void logWebsiteAudit(req, { eventId, action: 'seo_audit', note: `${r.pages} pages: ${r.tally.fail} to fix (${r.tally.high} important), ${r.tally.pass} fine, ${r.tally.unknown} could not be checked` })
    return NextResponse.json({ report: r })
  } catch (e) {
    console.error('[seo-audit]', e instanceof Error ? e.message : e)
    return NextResponse.json({ error: 'The check failed. Try again.' }, { status: 500 })
  }
}
