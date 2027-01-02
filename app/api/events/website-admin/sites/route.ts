// event-dates: project-dates-ok — display only: the list labels the current edition with eventDays() (event days, else project dates); "finished" uses the real event days only
import { eventDays, eventEnded, strictEventDays } from '@/app/lib/events/event-days'
import { NextRequest, NextResponse } from 'next/server'
import { supabaseAdmin } from '@/app/lib/supabase'
import { getSession } from '@/app/lib/access/session'
import { websiteRole } from '@/app/lib/website-admin/access'
import { profileForUrl } from '@/app/lib/website-admin/profiles-list'
import { canOpenSetup } from '@/app/lib/website-admin/series-access'
import { editionProfile } from '@/app/lib/website-admin/site-details'
import { DETAILS_KIND, liveDetails } from '@/app/lib/website-admin/site-details-store'
import { finished, type SetupState } from '@/app/lib/website-admin/setup-flow'
import { isQuiet, marksInSetup, type Mark } from '@/app/lib/website-admin/site-in-setup'
import { allSites, type SiteRow } from '@/app/lib/website-admin/sites'

/* GET -> the websites this person may open (platform admins: all; others: sites they approve or, as module editors, all), each with its current edition and what needs a person:
   failed checks, changes waiting for approval, a setup that is not finished, and an event that has finished. */
export async function GET(req: NextRequest) {
  const session = getSession(req)
  if (!session) return NextResponse.json({ error: 'Not signed in.' }, { status: 401 })
  const [all, canSetUp] = await Promise.all([allSites(), canOpenSetup(session)])
  const roles = await Promise.all(all.map(s => websiteRole(session, s.anchorId)))
  const mine = all.map((s, i) => ({ s, role: roles[i] })).filter((x): x is { s: SiteRow; role: NonNullable<typeof x.role> } => !!x.role)
  const ids = [...new Set(mine.flatMap(({ s }) => [s.anchorId, s.currentEventId]))]
  const since = new Date(Date.now() - 3 * 86_400_000).toISOString()
  const [{ data: evs }, details, { data: pending }, { data: checks }, inSetup, { data: setups }] = await Promise.all([
    supabaseAdmin.from('events').select('id, name, timezone, actual_start_date, actual_end_date, event_date, end_date').in('id', ids),
    liveDetails().catch(() => new Map()),
    supabaseAdmin.from('website_versions').select('event_id, kind').eq('status', 'pending'),
    supabaseAdmin.from('site_health_checks').select('site_id, check_key, status, checked_at').in('site_id', mine.map(({ s }) => s.id)).gte('checked_at', since).order('checked_at', { ascending: false }).limit(2000),
    marksInSetup().catch(() => new Map<string, Mark>()), supabaseAdmin.from('website_content_state').select('event_id, findings->done, findings->launch, findings->startedBy').eq('path', '__setup__'),
  ])
  const byId = new Map((evs ?? []).map(e => [e.id as string, e]))
  const latest = new Map<string, { site: string; key: string; status: string }>()
  for (const c of checks ?? []) { const k = `${c.site_id}|${c.check_key}`; if (!latest.has(k)) latest.set(k, { site: c.site_id as string, key: c.check_key as string, status: c.status as string }) }
  // The mark alone is enough: a registration that broke off half-way has nothing else. hidden = left out of the daily checks for now.
  const unfinished = (id: string) => { const m = inSetup.get(id), x = ((setups ?? []) as unknown as (Pick<SetupState, 'done' | 'launch' | 'startedBy'> & { event_id: string })[]).find(y => y.event_id === id); return m || (x && !finished(x)) ? { by: x?.startedBy || m?.by || null, hidden: !!m && isQuiet(m, Date.now()) } : null }
  const rows = mine.map(({ s, role }) => {
    const cur = byId.get(s.currentEventId), profile = profileForUrl(s.siteUrl) ?? editionProfile(details.get(s.anchorId), s.siteUrl)
    return {
      anchorId: s.anchorId, siteUrl: s.siteUrl, role, archived: s.archived, edition: details.has(s.anchorId) ? { series: details.get(s.anchorId)!.series as string, country: details.get(s.anchorId)!.country as string } : null,
      setup: unfinished(s.anchorId), seriesHome: !!profile?.seriesHome, series: profile?.series ?? null, title: profile?.name ?? (byId.get(s.anchorId)?.name as string | undefined) ?? 'Website',
      currentEventId: s.currentEventId, currentEventName: cur?.name ?? null, currentEventDate: cur && !profile?.seriesHome ? eventDays(cur).start : null,
      waiting: (pending ?? []).filter(p => p.event_id === s.anchorId && p.kind !== DETAILS_KIND).length, failing: s.archived ? [] : [...latest.values()].filter(c => c.site === s.id && c.status === 'fail').map(c => c.key),
      toArchive: !!cur && !s.archived && !!profile?.series && !profile.seriesHome && eventEnded(strictEventDays(cur).end, new Date(), cur.timezone as string | null),
    }
  }).sort((a, b) => a.title.localeCompare(b.title))
  return NextResponse.json({ sites: rows, canSetUp, setupWaiting: canSetUp ? (pending ?? []).filter(p => p.kind === DETAILS_KIND).length : 0 })
}
