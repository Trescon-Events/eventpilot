import { supabaseAdmin } from '@/app/lib/supabase'
import { ARCHIVE_KIND } from './site-archive'
import { asSwitch, setupAnswer, type SetupAnswer } from './site-setup'

export const BANNER_KIND = 'site_banner'

/** The approved switch of one website; off when nothing was ever approved. */
export async function liveBanner(eventId: string): Promise<{ on: boolean }> {
  const { data } = await supabaseAdmin.from('website_versions').select('snapshot').eq('event_id', eventId).eq('kind', BANNER_KIND).eq('status', 'published').order('published_at', { ascending: false }).limit(1).maybeSingle()
  return asSwitch(data?.snapshot) ?? { on: false }
}

/** Null = not a domain we manage. Throws when the database cannot be read: the router then keeps its last good answer instead of switching everything off. */
export async function domainSetup(host: string): Promise<SetupAnswer | null> {
  if (!setupAnswer(host, [])) return null
  const [sites, versions] = await Promise.all([
    supabaseAdmin.from('event_sites').select('event_id, live_url, commissioning_state'),
    supabaseAdmin.from('website_versions').select('event_id, kind, snapshot').in('kind', [BANNER_KIND, ARCHIVE_KIND]).eq('status', 'published').order('published_at', { ascending: true }),
  ])
  if (sites.error || versions.error) throw new Error('The website list could not be read.')
  const on = new Map((versions.data ?? []).filter(v => v.kind === BANNER_KIND).map(v => [v.event_id as string, asSwitch(v.snapshot)?.on ?? false]))   // the latest one wins
  const archives = new Map((versions.data ?? []).filter(v => v.kind === ARCHIVE_KIND).map(v => [v.event_id as string, v.snapshot]))
  return setupAnswer(host, (sites.data ?? []).map(s => ({ archives: archives.get(s.event_id as string), liveUrl: s.live_url as string | null, on: s.commissioning_state !== 'archived' && (on.get(s.event_id as string) ?? false) })))
}
