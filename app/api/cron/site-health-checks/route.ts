import { NextRequest, NextResponse } from 'next/server'
import { supabaseAdmin } from '@/app/lib/supabase'
import { runHealthChecks } from '@/app/lib/site-ops/health-checks'
import { quietWebsites } from '@/app/lib/website-admin/site-in-setup'
import { sendAlert } from '@/app/lib/alerts/send'

/*
  GET /api/cron/site-health-checks
  Auth: Authorization: Bearer <CRON_SECRET>
  Scheduled daily by .github/workflows/site-health-checks.yml (GitHub Actions, like the other cron routes). No cron-job.org registration needed.

  Runs the Phase 3 health checks (see app/lib/site-ops/health-checks.ts)
  against every non-archived event_sites row and appends results to
  site_health_checks. Appends rather than upserts — each row is a point-
  in-time record, same audit-log style as this codebase's other health/
  status tables. See docs/EventPilot-SiteOps-Build-Spec-v1.1.md section 5.6.
*/
export const runtime = 'nodejs'
export const maxDuration = 60

export async function GET(req: NextRequest) {
  const auth = req.headers.get('authorization')
  if (auth !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ error: 'Unauthorised' }, { status: 401 })
  }

  const { data: all, error } = await supabaseAdmin
    .from('event_sites')
    .select('id, live_url, event_id')
    .neq('commissioning_state', 'archived')

  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  const inSetup = await quietWebsites(), sites = (all ?? []).filter(s => !inSetup.has(s.event_id as string))      // a website that is still being set up would be reported as broken
  if (sites.length === 0) return NextResponse.json({ ok: true, sitesChecked: 0 })

  let sitesChecked = 0
  const failures: { siteId: string; error: string }[] = []

  for (const site of sites) {
    try {
      // Previous status per check, read BEFORE inserting today's rows, so an alert goes out once when a check starts failing (not every day it stays failed).
      const { data: prevRows } = await supabaseAdmin.from('site_health_checks').select('check_key, status').eq('site_id', site.id).order('checked_at', { ascending: false }).limit(100)
      const prev = new Map<string, string>()
      for (const r of (prevRows ?? [])) if (!prev.has(r.check_key as string)) prev.set(r.check_key as string, r.status as string)
      const results = await runHealthChecks(site)
      await supabaseAdmin.from('site_health_checks').insert(
        results.map(r => ({ site_id: site.id, check_key: r.checkKey, status: r.status, detail: r.detail }))
      )
      const newlyFailing = results.filter(r => r.status === 'fail' && prev.get(r.checkKey) !== 'fail')
      if (newlyFailing.length) {
        const { data: ev } = await supabaseAdmin.from('events').select('name').eq('id', site.event_id).maybeSingle()
        const name = (ev?.name as string) ?? 'an event website'
        const lines = newlyFailing.map(r => `${r.checkKey.replace(/_/g, ' ')}: ${r.detail}`)
        const esc = (t: string) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;')
        await sendAlert('site_health_failed', {
          subject: `Website check failed: ${name}`,
          html: `<p>The daily website check for <strong>${esc(name)}</strong> found a problem:</p><ul>${lines.map(l => `<li>${esc(l)}</li>`).join('')}</ul><p>Open Website Admin for this event in EventPilot to see all checks.</p>`,
          bellTitle: `Website check failed: ${name}`, bellBody: lines.join(' · '),
          link: `/admin/events/${site.event_id}/website-admin`, eventId: site.event_id as string,
        })
      }
      sitesChecked++
    } catch (e) {
      failures.push({ siteId: site.id, error: e instanceof Error ? e.message : 'unknown error' })
    }
  }

  return NextResponse.json({ ok: true, sitesChecked, failed: failures.length, failures })
}
