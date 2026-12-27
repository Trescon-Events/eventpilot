import { NextRequest, NextResponse } from 'next/server'
import { Resend } from 'resend'
import { systemFrom } from '@/app/lib/email/system-mail'
import { supabaseAdmin } from '@/app/lib/supabase'
import { refreshResults, buildPlatformLinksHtml, type ChannelResult } from '@/app/lib/events/social-publish'

/* GET /api/cron/announcements/sync-status
   GitHub Actions / cron, every 15 minutes, Authorization: Bearer CRON_SECRET.
   For every 'scheduled' announcement past its scheduled_for, reads its posts back from HubSpot and marks published/failed.
   Matches this repo's existing cron auth convention (see app/api/cron/content-analytics/route.ts).

   HubSpot posts AS a person, so each announcement is read with the HubSpot sign-in of whoever scheduled it (scheduled_by). If that
   person's sign-in has lapsed the row simply stays 'scheduled' (counted as `skipped` in the response) until they reconnect HubSpot — the live status check or their next visit then resolves it. A post can
   target several channels at once (see publish_results, keyed by HubSpot channel id) — the announcement only flips to a terminal
   status once every one of its channels has resolved (no channel still 'QUEUE'). */
export async function GET(req: NextRequest) {
  const authHeader = req.headers.get('authorization')
  const cronSecret = process.env.CRON_SECRET
  if (cronSecret && authHeader !== `Bearer ${cronSecret}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const { data: due, error } = await supabaseAdmin
    .from('stakeholder_announcements')
    .select('id, scheduled_for, scheduled_by, publish_results, speaker_id, partner_id, event:event_id(id, name), creator:created_by(email), scheduler:scheduled_by(email)')
    .eq('status', 'scheduled')
    .lte('scheduled_for', new Date().toISOString())
    .not('publish_results', 'is', null)

  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  if (!due || due.length === 0) return NextResponse.json({ checked: 0, published: 0, failed: 0 })

  let publishedCount = 0
  let failedCount = 0
  let skipped = 0

  for (const row of due) {
    const event = Array.isArray(row.event) ? row.event[0] : row.event
    const results = (row.publish_results ?? {}) as Record<string, ChannelResult>
    if (!event || Object.keys(results).length === 0) continue
    if (!row.scheduled_by) { skipped++; continue }   // nobody to read it with — an older row; leave it for a person to open
    // Rows scheduled through Postiz (before the HubSpot move) hold Postiz ids (uuids); HubSpot post ids are numeric — leave the old ones alone.
    if (Object.values(results).some(r => !/^\d+$/.test(String(r.postId)))) { skipped++; continue }

    const res = await refreshResults(row.scheduled_by as string, results)
    if ('error' in res && res.error) { skipped++; continue }   // sign-in lapsed / HubSpot unreachable — stays 'scheduled'
    const { updatedResults, anyQueue, anyError } = res as { updatedResults: Record<string, ChannelResult>; anyQueue: boolean; anyError: boolean }

    if (anyQueue) {
      // Still in flight on at least one channel — leave as 'scheduled', just refresh the per-channel state detail for the UI.
      await supabaseAdmin.from('stakeholder_announcements').update({ publish_results: updatedResults, updated_at: new Date().toISOString() }).eq('id', row.id)
      continue
    }

    if (anyError) {
      await supabaseAdmin.from('stakeholder_announcements').update({ status: 'failed', publish_results: updatedResults, updated_at: new Date().toISOString() }).eq('id', row.id)
      failedCount++
      await notifyMMOfFailure(row, { id: event.id, name: event.name }).catch(e => console.error('Failure notification failed:', e))
    } else {
      await supabaseAdmin.from('stakeholder_announcements').update({ status: 'published', published_at: new Date().toISOString(), publish_results: updatedResults, updated_at: new Date().toISOString() }).eq('id', row.id)
      publishedCount++
      await notifySchedulerOfPublish(row, { id: event.id, name: event.name }, updatedResults).catch(e => console.error('Publish notification failed:', e))
    }
  }

  return NextResponse.json({ checked: due.length, published: publishedCount, failed: failedCount, skipped })
}

type DueRow = {
  id: string; speaker_id: string | null; partner_id: string | null
  creator: { email: string } | { email: string }[] | null
  scheduler: { email: string } | { email: string }[] | null
}
type EventInfo = { id: string; name: string }

// "Let the user get a notification when they go live fully and published
// on all the selected channels, so they can go straight to that published
// page" (2026-08-28, per Madhu). Gated on scheduled_by rather than
// created_by (see schedule/route.ts's own comment) — as of 2026-08-31,
// publish-now/route.ts stamps this too, since its live progress popup
// gives up after ~88s and can be closed before Postiz confirms, leaving
// this cron as the only thing that ever resolves the post; without the
// stamp that fallback path notified no one. Deep link matches Queue's own "Open"
// link convention exactly (tab=announcements&announcement=id), plus
// `kind` for a partner announcement (Queue's own link omits it, which is
// actually a pre-existing gap for partner rows there — not touching that
// here, just not repeating it in this new link).
async function notifySchedulerOfPublish(
  row: DueRow, event: EventInfo,
  publishResults: Record<string, { success: boolean; postId: string; state?: string; url?: string }>,
) {
  if (!process.env.RESEND_API_KEY) return
  const scheduler = Array.isArray(row.scheduler) ? row.scheduler[0] : row.scheduler
  if (!scheduler?.email) return

  const resend = new Resend(process.env.RESEND_API_KEY)
  const from = systemFrom()
  const siteUrl = process.env.NEXT_PUBLIC_SITE_URL || 'https://eventpilot.tresconglobal.com'
  const stakeholderId = row.speaker_id ?? row.partner_id
  if (!stakeholderId) return
  const kindParam = row.partner_id && !row.speaker_id ? '&kind=partner' : ''
  const publishedUrl = `${siteUrl}/admin/events/${event.id}/stakeholders/${stakeholderId}?tab=announcements&announcement=${row.id}${kindParam}`

  // Direct platform links + tagging reminder (2026-09-21, Madhu) — this
  // email used to only link back into EventPilot, leaving the producer to
  // dig up each platform's own post separately before they could even
  // start tagging companies/people on it. buildPlatformLinksHtml is the
  // same helper the notify-internal/notify-external templates already
  // use for exactly this list, just never wired into THIS email before.
  const platformLinksHtml = await buildPlatformLinksHtml(publishResults, event.id).catch(() => '')

  await resend.emails.send({
    from,
    to: scheduler.email,
    subject: `Now live: your scheduled announcement for ${event.name}`,
    /* eslint-disable no-restricted-syntax -- email HTML; clients can't render CSS custom properties, literal colors required (matches this file's existing failure-notification convention) */
    html: `<p style="font-family:sans-serif;font-size:14px;color:#2D3E50">
             Your post for ${event.name} is live! Don&apos;t forget to tag the companies and people it mentions on each platform.
           </p>
           ${platformLinksHtml ? `<p style="font-family:sans-serif;font-size:14px;color:#2D3E50">${platformLinksHtml}</p>` : ''}
           <p><a href="${publishedUrl}" style="color:#00695C">Open it in EventPilot →</a> to confirm tagging and notify internal/external stakeholders.</p>`,
    /* eslint-enable no-restricted-syntax */
  })
}

async function notifyMMOfFailure(row: DueRow, event: EventInfo) {
  if (!process.env.RESEND_API_KEY) return
  const creator = Array.isArray(row.creator) ? row.creator[0] : row.creator
  if (!creator?.email) return

  const resend = new Resend(process.env.RESEND_API_KEY)
  const from = systemFrom()
  const siteUrl = process.env.NEXT_PUBLIC_SITE_URL || 'https://eventpilot.tresconglobal.com'

  await resend.emails.send({
    from,
    to: creator.email,
    subject: `Publish failed: announcement for ${event.name}`,
    /* eslint-disable no-restricted-syntax -- email HTML; clients can't render CSS custom properties, literal colors required (matches app/api/content/posts/[id]/approve/route.ts's existing convention) */
    html: `<p style="font-family:sans-serif;font-size:14px;color:#2D3E50">
             HubSpot reported a publishing failure for an announcement scheduled for ${event.name}. Please check the post and try again.
           </p>
           <p><a href="${siteUrl}/admin/events/${event.id}/creative-templates" style="color:#00695C">Review in EventPilot →</a></p>`,
    /* eslint-enable no-restricted-syntax */
  })
}
