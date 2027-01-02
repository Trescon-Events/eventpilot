import { NextRequest, NextResponse } from 'next/server'
import { supabaseAdmin } from '@/app/lib/supabase'
import { getSession } from '@/app/lib/access/session'
import { websiteRole } from '@/app/lib/website-admin/access'
import { siteProfile } from '@/app/lib/website-admin/profiles'
import { finished } from '@/app/lib/website-admin/setup-flow'
import { loadSetup } from '@/app/lib/website-admin/setup-store'
import { marksInSetup } from '@/app/lib/website-admin/site-in-setup'
import { openCount } from '@/app/lib/website-admin/site-changes-store'
import { formsState } from '@/app/lib/website-admin/site-forms-store'
import { hasSharedBanner } from '@/app/lib/website-admin/site-setup'
import { liveBanner } from '@/app/lib/website-admin/site-setup-store'
import { alertsWaiting } from '@/app/lib/website-admin/visit-alerts-store'

/* GET /api/events/website-admin/overview?event_id=X — the registered site, its Google connections (status only, never credentials) and the latest result of each
   health check, plus what waits for approval, the number of approvers and the last change. Read-only; anyone with Website Admin access for this event. */
export async function GET(req: NextRequest) {
  const eventId = req.nextUrl.searchParams.get('event_id') ?? ''
  if (!/^[0-9a-f-]{36}$/i.test(eventId)) return NextResponse.json({ error: 'event_id required' }, { status: 400 })
  const role = await websiteRole(getSession(req), eventId)
  if (!role) return NextResponse.json({ error: 'Not authorized.' }, { status: 403 })

  const { data: site } = await supabaseAdmin.from('event_sites').select('id, live_url, repo_url, preview_url, hosting_provider, commissioning_state').eq('event_id', eventId).maybeSingle()
  if (!site) return NextResponse.json({ role, title: null, site: null, connections: [], health: [], waiting: [], approvers: 0, lastChange: null })

  const [{ data: connections }, { data: checks }, { data: waiting }, { count: approvers }, { data: last }, profile, { data: ev }, { count: told }] = await Promise.all([
    supabaseAdmin.from('site_connections').select('provider, status, property_ref, last_verified_at, last_error').eq('site_id', site.id),
    supabaseAdmin.from('site_health_checks').select('check_key, status, detail, checked_at').eq('site_id', site.id).order('checked_at', { ascending: false }).limit(200),
    supabaseAdmin.from('website_versions').select('kind, created_at').eq('event_id', eventId).eq('status', 'pending'),
    supabaseAdmin.from('website_admin_approvers').select('id', { count: 'exact', head: true }).eq('event_id', eventId),
    supabaseAdmin.from('website_admin_audit').select('action, actor_name, created_at').eq('event_id', eventId).order('created_at', { ascending: false }).limit(1),
    siteProfile(eventId).catch(() => null),
    supabaseAdmin.from('events').select('name').eq('id', eventId).maybeSingle(),
    supabaseAdmin.from('website_admin_recipients').select('staff_id', { count: 'exact', head: true }).eq('event_id', eventId),
  ])
  const [setup, mark, changes, forms, banner, alerts] = await Promise.all([loadSetup(eventId).catch(() => null), marksInSetup().then(m => m.get(eventId), () => undefined), openCount(eventId).catch(() => 0), profile?.series ? formsState(eventId) : null, hasSharedBanner(site.live_url as string | null) ? liveBanner(eventId) : null, site.commissioning_state !== 'archived' && alertsWaiting(eventId).catch(() => false)])
  const latest = new Map<string, { check_key: string; status: string; detail: string; checked_at: string }>()
  for (const c of (checks ?? [])) if (!latest.has(c.check_key as string)) latest.set(c.check_key as string, c as never)
  return NextResponse.json({ role, title: profile?.name ?? ev?.name ?? null, site, connections: connections ?? [], health: [...latest.values()], waiting: waiting ?? [], approvers: approvers ?? 0, told, lastChange: last?.[0] ?? null, changes, forms, seriesHome: !!profile?.seriesHome, cookieBanner: banner ? banner.on : null, alertsWaiting: alerts, setup: mark || (setup && !finished(setup.state)) ? { by: setup?.state.startedBy || mark?.by || null } : null, canSetUp: !!profile?.series && !profile.seriesHome })
}
