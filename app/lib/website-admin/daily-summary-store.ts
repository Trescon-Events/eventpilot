import { supabaseAdmin } from '@/app/lib/supabase'
import { validateSummary, type SummarySettings } from './daily-summary'

export const SUMMARY_KIND = 'daily_summary'
/** Saved settings for a site, or null when never saved (the screen then shows defaults, switched off). */
export async function liveSummary(eventId: string): Promise<SummarySettings | null> {
  const { data } = await supabaseAdmin.from('website_versions').select('snapshot').eq('event_id', eventId).eq('kind', SUMMARY_KIND).eq('status', 'published').order('published_at', { ascending: false }).limit(1).maybeSingle()
  const c = validateSummary(data?.snapshot)
  return c.ok ? c.value : null
}
