import { supabaseAdmin } from '@/app/lib/supabase'
import { dubaiNow } from './daily-summary-time'
import { asSwitch } from './site-setup'
import { BANNER_KIND } from './site-setup-store'
import { fairFrom, onSince, validateAlerts, type VisitAlerts } from './visit-alerts'

export const ALERTS_KIND = 'visit_alerts'
/** The saved thresholds for a site, or null when none were ever saved (the screen then shows the defaults, switched off). */
export async function liveAlerts(eventId: string): Promise<VisitAlerts | null> {
  const { data } = await supabaseAdmin.from('website_versions').select('snapshot').eq('event_id', eventId).eq('kind', ALERTS_KIND).eq('status', 'published').order('published_at', { ascending: false }).limit(1).maybeSingle()
  const c = validateAlerts(data?.snapshot)
  return c.ok ? c.value : null
}

/** Since when the shared cookie banner is on, and the first day the alerts may compare. Both null for a website whose banner EventPilot does not switch: nothing is held back there. */
export async function alertsStart(eventId: string): Promise<{ since: string | null; from: string | null }> {
  const { data, error } = await supabaseAdmin.from('website_versions').select('snapshot, published_at').eq('event_id', eventId).eq('kind', BANNER_KIND).not('published_at', 'is', null)
  if (error) throw new Error(error.message)   // not "no banner": that would let the alerts start too early
  const since = onSince((data ?? []).map(v => ({ on: !!asSwitch(v.snapshot)?.on, at: v.published_at as string })))
  return { since, from: fairFrom(since) }
}
/** Has the day come, and has nobody decided yet? */
export async function alertsWaiting(eventId: string): Promise<boolean> {
  const [a, s] = await Promise.all([liveAlerts(eventId), alertsStart(eventId)])
  return !a && !!s.from && dubaiNow().today >= s.from
}
