import { NextRequest, NextResponse } from 'next/server'
import { supabaseAdmin } from '@/app/lib/supabase'
import { siteProfile } from '@/app/lib/website-admin/profiles'
import { buildSummary } from '@/app/lib/website-admin/daily-summary'
import { liveSummary } from '@/app/lib/website-admin/daily-summary-store'
import { notifyWebsiteAdmins } from '@/app/lib/website-admin/notify'
import { sendSystemMail } from '@/app/lib/email/system-mail'

/* GET /api/cron/website-daily-summary   Auth: Authorization: Bearer <CRON_SECRET>   Called every 30 minutes by .github/workflows/website-daily-summary.yml.
   For each site whose daily summary is ON: sends once a day, at or after the chosen Dubai time. A failure is recorded and the Access recipients are told (at most once a day per failure day). */
export const runtime = 'nodejs'
export const maxDuration = 120

export async function GET(req: NextRequest) {
  if (req.headers.get('authorization') !== `Bearer ${process.env.CRON_SECRET}`) return NextResponse.json({ error: 'Unauthorised' }, { status: 401 })
  const { data: rows } = await supabaseAdmin.from('website_versions').select('event_id').eq('kind', 'daily_summary').eq('status', 'published')
  const out: Record<string, string> = {}
  const dubai = new Date(Date.now() + 4 * 3600e3)
  const today = dubai.toISOString().slice(0, 10), minutes = dubai.getUTCHours() * 60 + dubai.getUTCMinutes()
  for (const eventId of [...new Set((rows ?? []).map(r => r.event_id as string))]) {
    const s = await liveSummary(eventId)
    if (!s || !s.enabled) { out[eventId] = 'off'; continue }
    const [hh, mm] = s.send_time_dubai.split(':').map(Number)
    const { data: st } = await supabaseAdmin.from('website_content_state').select('content_hash, findings').eq('event_id', eventId).eq('path', '__summary__').maybeSingle()
    const info = (st?.findings ?? {}) as { errorDay?: string }
    if (minutes < hh * 60 + mm || st?.content_hash === today) { out[eventId] = 'not due'; continue }
    try {
      const b = await buildSummary(eventId, s)
      if (!b.hubspot && !b.ga4) throw new Error(b.problems.join(' ') || 'No figures were available.')   // never send an empty email
      await sendSystemMail({ to: s.recipients, subject: b.subject, html: b.html })
      await supabaseAdmin.from('website_content_state').upsert({ event_id: eventId, path: '__summary__', content_hash: today, findings: { ok: true, problems: b.problems }, checked_at: new Date().toISOString() }, { onConflict: 'event_id,path' })
      out[eventId] = `sent to ${s.recipients.length}${b.problems.length ? ' (with gaps)' : ''}`
    } catch (e) {
      const msg = (e instanceof Error ? e.message : 'unknown').slice(0, 300)
      await supabaseAdmin.from('website_content_state').upsert({ event_id: eventId, path: '__summary__', content_hash: st?.content_hash ?? '', findings: { ok: false, error: msg, errorDay: today }, checked_at: new Date().toISOString() }, { onConflict: 'event_id,path' })
      out[eventId] = `failed: ${msg}`
      if (info.errorDay !== today) await notifyWebsiteAdmins(eventId, { subject: 'Daily summary could not be sent', html: `<p>The ${(await siteProfile(eventId))?.short ?? 'website'} daily summary email could not be sent today.</p><p>${msg.replace(/[<>&]/g, '')}</p><p>It will be retried at the next check.</p>`, bellTitle: 'Daily summary not sent', bellBody: msg, link: `/admin/events/${eventId}/website-admin` })
    }
  }
  return NextResponse.json({ ok: true, sites: out })
}
