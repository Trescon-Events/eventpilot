import { supabaseAdmin } from '@/app/lib/supabase'
import { getUrl } from './crawl'
import type { Stop } from './direct'
import { checkLinks } from './featured-check'
import { readSlot, type FeaturedItem, type SlotDef, type SlotNow } from './featured-slots'
import { siteProfile } from './profiles'
import { sameJson } from './same-json'
import type { SeoOverrides } from './seo-overrides'
import { seoChanges, type Shown } from './setting-changes'

/* What a change of the SEO settings does to the live website, looked up before anybody confirms it and again before it goes live: the links a list shows today (a saved list replaces all of them), and
   whether the pages it leads to open. Used for the preview, for saving, and when an approver decides about the change of an editor. */
export async function siteOrigin(eventId: string): Promise<string | null> {
  const { data } = await supabaseAdmin.from('event_sites').select('live_url').eq('event_id', eventId).maybeSingle()
  try { return data?.live_url ? new URL(data.live_url as string).origin : null } catch { return null }
}
/** Every list of this website with the links it shows now. */
export async function slotsNow(slots: SlotDef[], origin: string | null): Promise<Map<string, SlotNow>> {
  let html: string | null = null
  if (slots.length && origin) try { const r = await getUrl(`${origin}/`, 12_000); if (r.ok) html = await r.text() } catch { /* readSlot says that it did not open */ }
  return new Map(slots.map(s => [s.id, readSlot(html, s, origin ?? 'https://x.invalid')]))
}
const touched = (before: SeoOverrides, after: SeoOverrides) => [...new Set([...Object.keys(before.featured ?? {}), ...Object.keys(after.featured ?? {})])].filter(id => !sameJson(before.featured?.[id], after.featured?.[id]))

export type SeoCheck = { changes: string[]; notes: string[]; stop: Stop | null }
export async function checkSeo(eventId: string, before: SeoOverrides, after: SeoOverrides, o: { links: boolean } = { links: true }): Promise<SeoCheck> {
  const lists = touched(before, after), sets = lists.filter(id => after.featured?.[id]?.length)
  const had = new Set(Object.values(before.featured ?? {}).flat().map(i => i.path ?? i.url)), fresh = sets.flatMap(id => after.featured[id]).filter(i => i.path && !had.has(i.path))
  const moved = after.redirects.filter(r => !before.redirects.some(b => b.from === r.from && b.to === r.to))
  if (!lists.length && !moved.length) return { changes: seoChanges(before, after), notes: [], stop: null }

  const [origin, profile] = await Promise.all([siteOrigin(eventId), lists.length ? siteProfile(eventId) : null]), slots = profile?.featuredSlots ?? []
  const foreign = sets.filter(id => !slots.some(s => s.id === id))
  if (foreign.length) return { changes: [], notes: [], stop: { error: 'Nothing was saved. This website has no such list of links in EventPilot.', status: 400 } }
  const onSite = (p: string): FeaturedItem => ({ path: p, label: '' }), targets = moved.filter(r => r.to.startsWith('/'))
  const [now, health] = await Promise.all([slotsNow(slots.filter(s => lists.includes(s.id)), origin), o.links && origin ? checkLinks(origin, [...new Set([...fresh.map(i => i.path as string), ...targets.map(r => r.to)])].map(onSite)) : ({} as Awaited<ReturnType<typeof checkLinks>>)])

  const shown: Shown = {}; for (const [id, s] of now) if (s.ok) shown[id] = s.links
  const changes = seoChanges(before, after, shown), blind = sets.map(id => ({ def: slots.find(s => s.id === id)!, now: now.get(id) })).filter(x => !x.now?.ok)
  const result = (stop: Stop | null, notes: string[] = []): SeoCheck => ({ changes, notes, stop })
  if (blind.length) return result({ status: 409, error: `Nothing was saved. “${blind[0].def.label}” can’t be changed at the moment: ${blind[0].now && !blind[0].now.ok ? blind[0].now.why : 'its links could not be read'}. A saved list replaces every link the website shows there, so EventPilot has to know all of them first. Your other changes can be saved without this list.` })
  if (!o.links) return result(null)

  const dead = (p: string) => health[p]?.status === 'missing', gone = [...new Set(fresh.filter(i => dead(i.path as string)).map(i => i.path))], lost = targets.filter(r => dead(r.to)), round = targets.filter(r => health[r.to]?.to && health[r.to].to!.replace(/\/?$/, '/') === r.from.replace(/\/?$/, '/'))
  if (gone.length) return result({ status: 400, error: `Nothing was saved. These pages no longer exist on the site: ${gone.join(', ')}. Pick another page or remove the link.` })
  if (lost.length) return result({ status: 400, error: `Nothing was saved. ${lost.map(r => `${r.from} would lead to ${r.to}, and that page does not open`).join('. ')}. Choose a page that opens.` })
  if (round.length) return result({ status: 400, error: `Nothing was saved. ${round[0].to} leads back to ${round[0].from} today, so visitors would go round in circles. Choose another page.` })
  const unsure = [...new Set([...fresh.map(i => i.path as string), ...targets.map(r => r.to)].filter(p => !health[p] || health[p].status === 'unknown'))], outside = [...new Set(moved.filter(r => !r.to.startsWith('/')).map(r => r.to))]
  return result(null, [...(unsure.length ? [`Could not be checked, so open it yourself: ${unsure.join(', ')}.`] : []), ...(outside.length ? [`Leads to another website, which EventPilot does not open, so it could not be checked: ${outside.join(', ')}.`] : [])])
}
