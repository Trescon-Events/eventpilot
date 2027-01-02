import { NextRequest, NextResponse } from 'next/server'
import { supabaseAdmin } from '@/app/lib/supabase'
import { getSession } from '@/app/lib/access/session'
import { SUPER_ADMIN_EMAIL } from '@/app/lib/access/super-admin'
import { websiteRole, canApprove } from '@/app/lib/website-admin/access'
import { logWebsiteAudit } from '@/app/lib/website-admin/audit'
import { recordVersion, markPublished, listVersions } from '@/app/lib/website-admin/versions'
import { siteProfile } from '@/app/lib/website-admin/profiles'
import { defaultSummary, validateSummary, type SummarySettings } from '@/app/lib/website-admin/daily-summary'
import { buildDailyEmail } from '@/app/lib/website-admin/series-summary'
import { liveSummary, SUMMARY_KIND } from '@/app/lib/website-admin/daily-summary-store'
import { getGlobalSecretStatus, setGlobalSecret, GLOBAL_SECRET_IDS } from '@/app/lib/integrations/global-secrets'
import { SENDER } from '@/app/lib/email/sender-names'
import { sendSystemMail } from '@/app/lib/email/system-mail'

/* Daily summary email settings (moved from the Cloudflare Worker). Anyone with Website Admin access can edit and preview; SWITCHING IT ON (or saving while on) needs an approver, because it
   decides who receives the figures. Every save is a version that can be restored.
   GET  ?event_id=X
   POST {event_id, action:'preview', settings?}   -> builds today's email from real HubSpot + Google Analytics data; sends nothing.
   POST {event_id, action:'test'}                 -> sends the email ONLY to the signed-in person.
   POST {event_id, action:'save', settings, note} | {action:'restore', version_id}
   POST {event_id, action:'set_key', value}       -> Super/system admin only: saves the read-only HubSpot key (encrypted in the database; never shown again). */
const ID = /^[0-9a-f-]{36}$/i

async function sessionEmail(sid: string | null): Promise<string | null> {
  if (sid === 'super-admin') return SUPER_ADMIN_EMAIL
  if (!sid) return null
  const { data } = await supabaseAdmin.from('staff_members').select('email').eq('id', sid).maybeSingle()
  return (data?.email as string | null) ?? null
}

export async function GET(req: NextRequest) {
  const eventId = req.nextUrl.searchParams.get('event_id') ?? ''
  if (!ID.test(eventId)) return NextResponse.json({ error: 'event_id required' }, { status: 400 })
  const session = getSession(req)
  const role = await websiteRole(session, eventId)
  if (!role) return NextResponse.json({ error: 'Not authorized.' }, { status: 403 })
  const [live, versions, key, st] = await Promise.all([
    liveSummary(eventId), listVersions(eventId, SUMMARY_KIND, 20), getGlobalSecretStatus(GLOBAL_SECRET_IDS.hubspotDfsSummaryKey),
    supabaseAdmin.from('website_content_state').select('content_hash, findings, checked_at').eq('event_id', eventId).eq('path', '__summary__').maybeSingle(),
  ])
  const site = await siteProfile(eventId)
  return NextResponse.json({ site: site ? { brand: site.name, short: site.short, visitors: !!site.visitorProperty, series: site.series && !site.seriesHome ? site.series : null } : null, saved: !!live, settings: live ?? defaultSummary(site?.short ?? 'Website'), canApprove: canApprove(role), isAdmin: !!session?.adm,
    key: { configured: key.configured || !!process.env.HUBSPOT_DFS_SUMMARY_KEY, updatedAt: key.updatedAt, updatedByName: key.updatedByName },
    lastRun: st.data ? { day: st.data.content_hash, at: st.data.checked_at, info: st.data.findings } : null,
    versions: versions.map(v => ({ id: v.id, status: v.status, note: v.note, created_at: v.created_at, restored_from: v.restored_from })) })
}

export async function POST(req: NextRequest) {
  const b = await req.json().catch(() => null) as { event_id?: string; action?: string; settings?: unknown; note?: string; version_id?: string; value?: string } | null
  const eventId = b?.event_id ?? ''
  if (!ID.test(eventId)) return NextResponse.json({ error: 'event_id required' }, { status: 400 })
  const session = getSession(req)
  const role = await websiteRole(session, eventId)
  if (!role) return NextResponse.json({ error: 'Not authorized.' }, { status: 403 })
  const sid = session?.sid ?? null
  const profile = await siteProfile(eventId), inSeries = profile?.series && !profile.seriesHome ? profile.series : null
  const fallback = defaultSummary(profile?.short ?? 'Website')

  if (b?.action === 'set_key') {
    if (!session?.adm) return NextResponse.json({ error: 'Only an administrator can save the HubSpot key.' }, { status: 403 })
    if (!b.value?.trim() || b.value.length > 400) return NextResponse.json({ error: 'Paste the key.' }, { status: 400 })
    await setGlobalSecret(GLOBAL_SECRET_IDS.hubspotDfsSummaryKey, 'HubSpot read-only key (Website Admin daily summary)', b.value.trim(), sid === 'super-admin' ? null : sid)
    await logWebsiteAudit(req, { eventId, action: 'daily_summary_key_saved', targetType: 'integration', targetId: 'hubspot_dfs_summary_key' })   // never the value
    return NextResponse.json({ ok: true, message: 'Key saved (encrypted). It is not shown again.' })
  }

  if (b?.action === 'preview' || b?.action === 'test') {
    const checked = validateSummary(b.settings ?? (await liveSummary(eventId)) ?? fallback)
    const s: SummarySettings = checked.ok ? checked.value : fallback
    if (!checked.ok && b.settings) return NextResponse.json({ error: checked.error }, { status: 400 })
    const built = await buildDailyEmail(eventId, s)
    if (b.action === 'preview') return NextResponse.json({ subject: built.subject, html: built.html, problems: built.problems })
    const to = await sessionEmail(sid)
    if (!to) return NextResponse.json({ error: 'Your account has no email address to send the test to.' }, { status: 400 })
    try { await sendSystemMail({ to: [to], subject: `[TEST] ${built.subject}`, html: built.html, sender: SENDER.dailySummary }) } catch { return NextResponse.json({ error: 'The test email could not be sent.' }, { status: 502 }) }
    await logWebsiteAudit(req, { eventId, action: 'daily_summary_test_sent', targetType: 'event', targetId: eventId, note: 'to the signed-in person only' })
    return NextResponse.json({ ok: true, message: `Test sent to ${to}.` })
  }

  async function saveAndPublish(settings: SummarySettings, note: string | undefined, restoredFrom: string | null, action: string) {
    const before = (await liveSummary(eventId)) ?? fallback
    if (settings.enabled && inSeries) return NextResponse.json({ error: `This website's figures are part of the ${inSeries} daily email, so it has no email of its own.` }, { status: 400 })
    if (settings.enabled && !canApprove(role)) return NextResponse.json({ error: 'Only an approver can switch the daily email on or change it while it is on, because it decides who receives the figures.' }, { status: 403 })
    if (!(await logWebsiteAudit(req, { eventId, action: `${action}_started`, targetType: 'website_version', targetId: eventId, before, after: settings }))) return NextResponse.json({ error: 'Could not record the audit entry, so nothing was saved.' }, { status: 500 })
    const ver = await recordVersion({ eventId, kind: SUMMARY_KIND, snapshot: settings, note, createdBy: sid, status: 'pending', restoredFrom })
    if (!ver || !(await markPublished(ver.id, sid))) return NextResponse.json({ error: 'Could not save.' }, { status: 500 })
    await logWebsiteAudit(req, { eventId, action, targetType: 'website_version', targetId: ver.id })
    return NextResponse.json({ ok: true, message: settings.enabled ? 'Saved. The daily email will go out at the chosen time.' : 'Saved. The daily email is switched off.' })
  }
  if (b?.action === 'save') {
    const checked = validateSummary(b.settings)
    if (!checked.ok) return NextResponse.json({ error: checked.error }, { status: 400 })
    const before = (await liveSummary(eventId)) ?? fallback
    if (JSON.stringify(before) === JSON.stringify(checked.value)) return NextResponse.json({ error: 'Nothing has changed.' }, { status: 400 })
    return saveAndPublish(checked.value, (b.note ?? '').slice(0, 300) || undefined, null, 'daily_summary_saved')
  }
  if (b?.action === 'restore' && b.version_id) {
    const { data: old } = await supabaseAdmin.from('website_versions').select('id, snapshot').eq('id', b.version_id).eq('event_id', eventId).eq('kind', SUMMARY_KIND).maybeSingle()
    const checked = validateSummary(old?.snapshot)
    if (!old || !checked.ok) return NextResponse.json({ error: 'Version not found.' }, { status: 404 })
    return saveAndPublish(checked.value, 'Restored an earlier version', old.id as string, 'daily_summary_restored')
  }
  return NextResponse.json({ error: 'Unknown action.' }, { status: 400 })
}
