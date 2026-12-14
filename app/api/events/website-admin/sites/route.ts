import { NextRequest, NextResponse } from 'next/server'
import { supabaseAdmin } from '@/app/lib/supabase'
import { getSession } from '@/app/lib/access/session'
import { websiteRole } from '@/app/lib/website-admin/access'
import { allSites } from '@/app/lib/website-admin/sites'

/* GET -> the websites this person may open (platform admins: all; others: sites they approve or, as module editors, all). Each with its current edition. */
export async function GET(req: NextRequest) {
  const session = getSession(req)
  if (!session) return NextResponse.json({ error: 'Not signed in.' }, { status: 401 })
  const sites = await allSites()
  const ids = [...new Set(sites.flatMap(s => [s.anchorId, s.currentEventId]))]
  const { data: evs } = await supabaseAdmin.from('events').select('id, name, event_date').in('id', ids)
  const byId = new Map((evs ?? []).map((e: { id: string; name: string; event_date: string | null }) => [e.id, e]))
  const rows = []
  for (const s of sites) {
    const role = await websiteRole(session, s.anchorId)
    if (!role) continue
    const cur = byId.get(s.currentEventId)
    rows.push({ anchorId: s.anchorId, siteUrl: s.siteUrl, status: s.status, role, currentEventId: s.currentEventId, currentEventName: cur?.name ?? null, currentEventDate: cur?.event_date ?? null, siteName: byId.get(s.anchorId)?.name ?? null })
  }
  return NextResponse.json({ sites: rows })
}
