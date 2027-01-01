import { NextRequest, NextResponse } from 'next/server'
import { supabaseAdmin } from '@/app/lib/supabase'
import { getSession } from '@/app/lib/access/session'
import { websiteRole } from '@/app/lib/website-admin/access'
import { logWebsiteAudit } from '@/app/lib/website-admin/audit'
import { dubaiNow } from '@/app/lib/website-admin/daily-summary-time'
import { recordVersion, markPublished, listVersions } from '@/app/lib/website-admin/versions'
import { DEFAULT_ALERTS, evaluate, fetchDaily, validateAlerts, type VisitAlerts } from '@/app/lib/website-admin/visit-alerts'
import { alertsStart, liveAlerts, ALERTS_KIND } from '@/app/lib/website-admin/visit-alerts-store'

/* Web-visit alerts settings. Low-risk, so anyone with Website Admin access saves directly (no approver); every save is a version that can be restored.
   GET  ?event_id=X                           -> live settings (defaults if none saved), versions.
   POST {event_id, action:'preview', settings?} -> last 29 days from Google Analytics (the screen shows 8) + which alerts these (unsaved) thresholds would raise. Sends nothing.
   POST {event_id, action:'save', settings, note}  |  {action:'restore', version_id} */
const ID = /^[0-9a-f-]{36}$/i

export async function GET(req: NextRequest) {
  const eventId = req.nextUrl.searchParams.get('event_id') ?? ''
  if (!ID.test(eventId)) return NextResponse.json({ error: 'event_id required' }, { status: 400 })
  if (!(await websiteRole(getSession(req), eventId))) return NextResponse.json({ error: 'Not authorized.' }, { status: 403 })
  const [live, versions, start] = await Promise.all([liveAlerts(eventId), listVersions(eventId, ALERTS_KIND, 20), alertsStart(eventId)])
  return NextResponse.json({ saved: !!live, settings: live ?? DEFAULT_ALERTS, start: start.from && start.from > dubaiNow().today ? start.from : null, versions: versions.map(v => ({ id: v.id, status: v.status, note: v.note, created_at: v.created_at, restored_from: v.restored_from })) })
}

export async function POST(req: NextRequest) {
  const b = await req.json().catch(() => null) as { event_id?: string; action?: string; settings?: unknown; note?: string; version_id?: string } | null
  const eventId = b?.event_id ?? ''
  if (!ID.test(eventId)) return NextResponse.json({ error: 'event_id required' }, { status: 400 })
  const session = getSession(req)
  if (!(await websiteRole(session, eventId))) return NextResponse.json({ error: 'Not authorized.' }, { status: 403 })
  const sid = session?.sid ?? null

  if (b?.action === 'preview') {
    const checked = validateAlerts(b.settings ?? (await liveAlerts(eventId)) ?? DEFAULT_ALERTS)
    if (!checked.ok) return NextResponse.json({ error: checked.error }, { status: 400 })
    const d = await fetchDaily(eventId, checked.value.leads.event_name)
    if ('error' in d) return NextResponse.json({ error: d.error }, { status: 502 })
    return NextResponse.json({ host: d.host, days: d.days.slice(-8), ...evaluate(checked.value, d.days) })
  }

  async function saveAndPublish(settings: VisitAlerts, note: string | undefined, restoredFrom: string | null, auditAction: string) {
    const before = (await liveAlerts(eventId)) ?? null
    if (!(await logWebsiteAudit(req, { eventId, action: `${auditAction}_started`, targetType: 'website_version', targetId: eventId, before, after: settings }))) return NextResponse.json({ error: 'Could not record the audit entry, so nothing was saved.' }, { status: 500 })
    const ver = await recordVersion({ eventId, kind: ALERTS_KIND, snapshot: settings, note, createdBy: sid, status: 'pending', restoredFrom })
    if (!ver || !(await markPublished(ver.id, sid))) return NextResponse.json({ error: 'Could not save.' }, { status: 500 })
    await logWebsiteAudit(req, { eventId, action: auditAction, targetType: 'website_version', targetId: ver.id })
    return NextResponse.json({ ok: true, message: settings.enabled ? 'Saved. The daily check now uses these thresholds.' : 'Saved. Alerts are switched off, and nobody is reminded.' })
  }

  if (b?.action === 'save') {
    const checked = validateAlerts(b.settings)
    if (!checked.ok) return NextResponse.json({ error: checked.error }, { status: 400 })
    const before = await liveAlerts(eventId)   // null = nobody decided yet: then "no alerts" is a decision too, and it ends the reminders
    if (before && JSON.stringify(before) === JSON.stringify(checked.value)) return NextResponse.json({ error: 'Nothing has changed.' }, { status: 400 })
    return saveAndPublish(checked.value, (b.note ?? '').slice(0, 300) || undefined, null, 'visit_alerts_saved')
  }
  if (b?.action === 'restore' && b.version_id) {
    const { data: old } = await supabaseAdmin.from('website_versions').select('id, snapshot').eq('id', b.version_id).eq('event_id', eventId).eq('kind', ALERTS_KIND).maybeSingle()
    const checked = validateAlerts(old?.snapshot)
    if (!old || !checked.ok) return NextResponse.json({ error: 'Version not found.' }, { status: 404 })
    return saveAndPublish(checked.value, 'Restored an earlier version', old.id as string, 'visit_alerts_restored')
  }
  return NextResponse.json({ error: 'Unknown action.' }, { status: 400 })
}
