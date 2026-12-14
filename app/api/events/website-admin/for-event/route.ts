import { NextRequest, NextResponse } from 'next/server'
import { supabaseAdmin } from '@/app/lib/supabase'
import { getSession } from '@/app/lib/access/session'
import { websiteRole } from '@/app/lib/website-admin/access'
import { siteForEvent } from '@/app/lib/website-admin/sites'

/* GET ?event_id=X -> which website (if any) this event workspace belongs to, and whether X is its current edition. Used by the Website card inside an event workspace. */
export async function GET(req: NextRequest) {
  const eventId = req.nextUrl.searchParams.get('event_id') ?? ''
  if (!/^[0-9a-f-]{36}$/i.test(eventId)) return NextResponse.json({ error: 'event_id required' }, { status: 400 })
  const session = getSession(req)
  if (!session) return NextResponse.json({ error: 'Not signed in.' }, { status: 401 })
  const site = await siteForEvent(eventId)
  if (!site) return NextResponse.json({ site: null })
  const { data: cur } = await supabaseAdmin.from('events').select('name').eq('id', site.currentEventId).maybeSingle()
  return NextResponse.json({ site: { anchorId: site.anchorId, siteUrl: site.siteUrl, currentEventName: (cur as { name?: string } | null)?.name ?? null, isCurrent: site.currentEventId === eventId, canOpen: !!(await websiteRole(session, site.anchorId)) } })
}
