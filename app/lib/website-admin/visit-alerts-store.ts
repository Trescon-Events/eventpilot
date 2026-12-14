import { supabaseAdmin } from '@/app/lib/supabase'
import { validateAlerts, type VisitAlerts } from './visit-alerts'

export const ALERTS_KIND = 'visit_alerts'
/** The saved thresholds for a site, or null when none were ever saved (the screen then shows the defaults, switched off). */
export async function liveAlerts(eventId: string): Promise<VisitAlerts | null> {
  const { data } = await supabaseAdmin.from('website_versions').select('snapshot').eq('event_id', eventId).eq('kind', ALERTS_KIND).eq('status', 'published').order('published_at', { ascending: false }).limit(1).maybeSingle()
  const c = validateAlerts(data?.snapshot)
  return c.ok ? c.value : null
}
