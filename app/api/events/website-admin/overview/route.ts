import { NextRequest, NextResponse } from 'next/server'
import { supabaseAdmin } from '@/app/lib/supabase'
import { getSession } from '@/app/lib/access/session'
import { websiteRole } from '@/app/lib/website-admin/access'

/* GET /api/events/website-admin/overview?event_id=X — the registered site, its Google connections (status only, never credentials) and the latest result of each
   health check. Read-only; anyone with Website Admin access for this event. */
export async function GET(req: NextRequest) {
  const eventId = req.nextUrl.searchParams.get('event_id') ?? ''
  if (!/^[0-9a-f-]{36}$/i.test(eventId)) return NextResponse.json({ error: 'event_id required' }, { status: 400 })
  const role = await websiteRole(getSession(req), eventId)
  if (!role) return NextResponse.json({ error: 'Not authorized.' }, { status: 403 })

  const { data: site } = await supabaseAdmin.from('event_sites').select('id, live_url, repo_url, preview_url, hosting_provider, commissioning_state').eq('event_id', eventId).maybeSingle()
  if (!site) return NextResponse.json({ role, site: null, connections: [], health: [] })

  const [{ data: connections }, { data: checks }] = await Promise.all([
    supabaseAdmin.from('site_connections').select('provider, status, property_ref, last_verified_at, last_error').eq('site_id', site.id),
    supabaseAdmin.from('site_health_checks').select('check_key, status, detail, checked_at').eq('site_id', site.id).order('checked_at', { ascending: false }).limit(200),
  ])
  const latest = new Map<string, { check_key: string; status: string; detail: string; checked_at: string }>()
  for (const c of (checks ?? [])) if (!latest.has(c.check_key as string)) latest.set(c.check_key as string, c as never)
  return NextResponse.json({ role, site, connections: connections ?? [], health: [...latest.values()] })
}
