import { supabaseAdmin } from '@/app/lib/supabase'
import { notifyStaff } from '@/app/lib/notify'
import { sendSystemMail } from '@/app/lib/email/system-mail'
import { getHubspotSocialAccessToken } from './auth'

/* Reconnect nudge (2026-12-27). HubSpot posts as the person who connected, so when that person's HubSpot sign-in lapses (HubSpot revokes it, a password reset, an admin removes the app),
   every post they have waiting would silently fail. Run by the 10-minute Shorts job: for each person with a post still waiting in HubSpot (a scheduled/queued short, or a scheduled
   speaker/partner announcement), try to get a working token (this also refreshes a token that is about to expire). If their sign-in is gone, send ONE bell + email, then at most one reminder a day
   until they reconnect. Never throws. */

const APP_URL = 'https://eventpilot.tresconglobal.com'
const EVERY_MS = 24 * 3600_000

type Waiting = { count: number; next: string | null }

async function waitingByPerson(): Promise<Map<string, Waiting>> {
  const out = new Map<string, Waiting>()
  const add = (staff: string | null | undefined, when: string | null | undefined) => {
    if (!staff || staff === 'super-admin') return
    const w = out.get(staff) ?? { count: 0, next: null }
    w.count++
    if (when && (!w.next || when < w.next)) w.next = when
    out.set(staff, w)
  }
  const [shorts, anns] = await Promise.all([
    supabaseAdmin.from('short_publications').select('created_by_staff_id, scheduled_for').eq('channel_kind', 'hubspot').in('status', ['queued', 'scheduled']).limit(1000),
    supabaseAdmin.from('stakeholder_announcements').select('scheduled_by, scheduled_for, publish_results').eq('status', 'scheduled').limit(1000),
  ])
  for (const r of shorts.data ?? []) add(r.created_by_staff_id as string | null, r.scheduled_for as string | null)
  for (const r of anns.data ?? []) {
    // only announcements that went through HubSpot (HubSpot post ids are numeric; the old Postiz ones are not)
    const ids = Object.values((r.publish_results ?? {}) as Record<string, { postId?: string }>).map(x => String(x.postId ?? ''))
    if (ids.length && ids.every(i => /^\d+$/.test(i))) add(r.scheduled_by as string | null, r.scheduled_for as string | null)
  }
  return out
}

export async function nudgeLapsedHubspotSignIns(): Promise<{ checked: number; nudged: number }> {
  let checked = 0, nudged = 0
  try {
    const waiting = await waitingByPerson()
    for (const [staffId, w] of waiting) {
      checked++
      const t = await getHubspotSocialAccessToken(staffId)
      if (!('error' in t) || t.error !== 'needs_reconnect') continue   // fine, or a passing HubSpot hiccup: do nothing
      const { data: c, error: ce } = await supabaseAdmin.from('hubspot_social_connections').select('id, reconnect_nudged_at').eq('staff_id', staffId).maybeSingle()
      if (ce || !c) continue   // cannot tell when they were last told (e.g. the column is not there yet): say nothing rather than risk repeating
      if (c.reconnect_nudged_at && Date.now() - Date.parse(c.reconnect_nudged_at as string) < EVERY_MS) continue
      const when = w.next ? ` The first is due ${new Date(w.next).toUTCString().replace(/:\d\d GMT/, ' UTC')}.` : ''
      const title = 'Reconnect HubSpot: your posts are waiting'
      const body = `Your HubSpot sign-in has expired, so ${w.count} post${w.count === 1 ? '' : 's'} you scheduled through EventPilot will not go out until you reconnect.${when} It takes a minute: open EventPilot and click Reconnect HubSpot.`
      const link = '/admin/settings/integrations'
      await notifyStaff([staffId], { type: 'hubspot_reconnect', title, body, link })
      const { data: s } = await supabaseAdmin.from('staff_members').select('email').eq('id', staffId).maybeSingle()
      // eslint-disable-next-line no-restricted-syntax -- email HTML needs literal colours (mail clients cannot read CSS custom properties)
      if (s?.email) await sendSystemMail({ to: s.email as string, subject: title, html: `<p style="font-family:Arial,sans-serif;font-size:15px;line-height:1.6;color:#1A2530;">${body.replace(/</g, '&lt;')}</p><p style="font-family:Arial,sans-serif;font-size:15px;"><a href="${APP_URL}${link}">Reconnect HubSpot in EventPilot</a></p>` }).catch(() => undefined)
      await supabaseAdmin.from('hubspot_social_connections').update({ reconnect_nudged_at: new Date().toISOString() }).eq('id', c.id)
      nudged++
    }
  } catch (e) { console.error('[hubspot] reconnect nudge failed:', e instanceof Error ? e.message : e) }
  return { checked, nudged }
}
