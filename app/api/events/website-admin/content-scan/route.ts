import { NextRequest, NextResponse } from 'next/server'
import { getSession } from '@/app/lib/access/session'
import { websiteRole } from '@/app/lib/website-admin/access'
import { logWebsiteAudit } from '@/app/lib/website-admin/audit'
import { scanSite } from '@/app/lib/website-admin/content-scan'

/* POST {event_id, force?} — "Check website content" button: scans the current-edition pages against the event's content rules. Read-only; warnings only. */
export const maxDuration = 120
export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => null) as { event_id?: string; force?: boolean } | null
  const eventId = body?.event_id ?? ''
  if (!/^[0-9a-f-]{36}$/i.test(eventId)) return NextResponse.json({ error: 'event_id required' }, { status: 400 })
  if (!(await websiteRole(getSession(req), eventId))) return NextResponse.json({ error: 'Not authorized.' }, { status: 403 })
  const out = await scanSite(eventId, { force: !!body?.force })
  if (!out.error) void logWebsiteAudit(req, { eventId, action: 'content_scan', note: `${out.pages} pages, ${out.rechecked} re-checked, ${out.newCount} new` })
  return NextResponse.json(out)
}
