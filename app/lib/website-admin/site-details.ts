import { COUNTRIES } from '@/app/lib/docuhub/locations'
import { seriesByKey, type Series, type SiteProfile } from './profiles-list'
import { scopeOf, siteKey } from './scope'

/* What the team chooses when it adds an edition of a series on the "Set up a website" screen: the website's folder, the name of the edition and its country. An approver approves it; from then on the
   edition has its own figures and its own section in the daily series email. No code change and no deploy. Pure; the database part is site-details-store.ts. */

/** google_place = where the event takes place, as Google is told while the event has no venue in EventPilot yet ('Jakarta, Indonesia'). Kept here and never written to the event: its venue is also used in emails, announcements and the event page. */
export type SiteDetails = { series: string; live_url: string; place: string; country: string; google_place?: string }

/** HubSpot forms write a few countries differently from the standard list. The value must match form_event_country exactly, or the edition's contacts are not found. */
const HUBSPOT_SPELLING: Record<string, string> = { 'United Arab Emirates': 'UAE' }
export const EVENT_COUNTRIES = [...new Set(COUNTRIES.map(c => HUBSPOT_SPELLING[c] ?? c))].sort((a, b) => a.localeCompare(b))
const CITIES: [RegExp, string][] = [[/dubai|abu dhabi|sharjah/i, 'UAE'], [/mumbai|bengaluru|bangalore|delhi|hyderabad|chennai/i, 'India'], [/riyadh|jeddah/i, 'Saudi Arabia'], [/jakarta/i, 'Indonesia'], [/manila/i, 'Philippines'], [/kuala lumpur/i, 'Malaysia'], [/singapore/i, 'Singapore']]

const RESERVED = /^\/(blogs?|assets|_site|api|cdn-cgi)\//
/** '/vietnam/' from whatever was picked or typed ('vietnam', 'worldaishow.com/vietnam', '/Vietnam/'); null when it cannot be the folder of a current edition. */
export function cleanFolder(series: Series, input: unknown): string | null {
  if (typeof input !== 'string') return null
  const t = input.trim().toLowerCase().replace(/^https?:\/\//, '').replace(/^www\./, '')
  const path = t.startsWith(series.key) ? t.slice(series.key.length) : t
  const f = `/${path.replace(/^\/+|\/+$/g, '')}/`
  if (!/^\/[a-z0-9-]+\/([a-z0-9-]+\/)?$/.test(f) || RESERVED.test(f) || /20\d\d\/$/.test(f)) return null
  return f
}
/** What a pasted link can mean. People paste any page of the website, so both the first folder and the first two are possible ('/philippines/speakers/' is a page, '/mumbai/enterprise/' is a website): the shortest one that opens
    as a website of its own is the right one, which only trying them can tell. */
export function foldersFromLink(series: Series, input: unknown): { folders: string[] } | { error: string } {
  const t = typeof input === 'string' ? input.trim().replace(/[?#].*$/, '') : ''
  if (!t) return { error: 'Paste the link of the website.' }
  const isLink = /^https?:\/\//i.test(t) || /^[^/\s]+\.[a-z]{2,}(\/|$)/i.test(t), at = isLink ? scopeOf(/^https?:/i.test(t) ? t : `https://${t}`) : null
  if (isLink && !at) return { error: 'That is not a complete link. Copy it from the address bar of the browser.' }
  if (at && at.host !== series.key) return { error: `This link is on ${at.host}. Paste the address visitors use on ${series.key}, for example ${series.key}/vietnam/.` }
  const parts = (at ? at.base : t).split('/').filter(Boolean)
  if (!parts.length) return { error: `This is the ${series.name} series page. Paste the link of the edition, for example ${series.key}/vietnam/.` }
  const folders = [parts.slice(0, 1), parts.slice(0, 2)].map(p => cleanFolder(series, p.join('/'))).filter(f => f !== null)
  if (!folders.length || !cleanFolder(series, parts[0])) return { error: `${series.key}/${parts[0]}/ is not the website of a current edition.` }
  return { folders: [...new Set(folders)] }
}
export const editionUrl = (series: Series, folder: string) => `https://${series.key}${folder}`

export function checkDetails(x: unknown): { ok: true; value: SiteDetails } | { ok: false; error: string } {
  const d = x as Partial<SiteDetails> | null, series = seriesByKey(d?.series)
  if (!d || !series) return { ok: false, error: 'Choose the series.' }
  const url = scopeOf(d.live_url), folder = url?.host === series.key ? cleanFolder(series, url.base) : null
  if (!folder) return { ok: false, error: `Choose the website's own folder on ${series.key}, for example ${series.key}/vietnam/.` }
  const place = String(d.place ?? '').trim().replace(/\s+/g, ' ')
  if (!/^[\p{L}\p{N}][\p{L}\p{N} &,.'()-]{1,59}$/u.test(place)) return { ok: false, error: 'Give the edition a name of 2 to 60 letters, for example Vietnam.' }
  if (typeof d.country !== 'string' || !EVENT_COUNTRIES.includes(d.country)) return { ok: false, error: 'Choose the country from the list.' }
  const where = String(d.google_place ?? '').trim().replace(/\s+/g, ' ')
  if (where && !/^[\p{L}\p{N}][\p{L}\p{N} &,.'’()\/-]{1,118}$/u.test(where)) return { ok: false, error: 'Write where the event takes place as city and country, for example Jakarta, Indonesia.' }
  return { ok: true, value: { series: series.key, live_url: editionUrl(series, folder), place, country: d.country, ...(where ? { google_place: where } : {}) } }
}

/** The usual cities of Trescon's event countries, most likely first. Only for suggestions: a person confirms the place. */
const EVENT_CITIES: Record<string, string[]> = {
  UAE: ['Dubai', 'Abu Dhabi', 'Sharjah'], India: ['Mumbai', 'Bengaluru', 'New Delhi', 'Delhi', 'Hyderabad', 'Chennai', 'Pune'], 'Saudi Arabia': ['Riyadh', 'Jeddah'], Indonesia: ['Jakarta', 'Bali'], Philippines: ['Manila', 'Cebu'], Malaysia: ['Kuala Lumpur'],
  Singapore: ['Singapore'], Vietnam: ['Ho Chi Minh City', 'Hanoi'], Thailand: ['Bangkok'], Egypt: ['Cairo'], Kenya: ['Nairobi'], Qatar: ['Doha'], Bahrain: ['Manama'], Oman: ['Muscat'], Kuwait: ['Kuwait City'], 'United Kingdom': ['London'], 'South Africa': ['Johannesburg', 'Cape Town'], Turkey: ['Istanbul'], Nigeria: ['Lagos'],
}
/** City and country for Google, read from the event's name and the website's own words. `sure` = the city was really found there. */
export function suggestPlace(country: string, texts: string[]): { place: string; sure: boolean } {
  const cities = EVENT_CITIES[country] ?? [], text = texts.join(' \n ')
  const found = cities.map(c => ({ c, n: [...text.matchAll(new RegExp(`(^|[^\\p{L}])${c}(?![\\p{L}])`, 'giu'))].length })).filter(x => x.n).sort((a, b) => b.n - a.n)[0]?.c
  const city = found ?? cities[0]
  return { place: !country ? '' : !city ? country : city === country ? city : `${city}, ${country}`, sure: !!found }
}

/** The settings of an approved edition. Only for the address that was approved: if the registered address is changed elsewhere, the edition has no settings until that is approved too. */
export function editionProfile(x: unknown, siteUrl: string | null | undefined): SiteProfile | null {
  const c = checkDetails(x), here = scopeOf(siteUrl)
  if (!c.ok || !here || siteKey(here) !== siteKey(scopeOf(c.value.live_url)!)) return null
  const s = seriesByKey(c.value.series)!
  return { brand: s.name, country: c.value.country, name: `${s.name} ${c.value.place}`, short: `${s.short} ${c.value.place}`, series: s.name, repo: null, visitorProperty: null, featuredSlots: [] }
}

/** First suggestions from the event's name; the user can change both. 'World AI Show Enterprise India 2027' -> 'Enterprise India', 'India'. */
export function suggestFor(series: Series, eventName: string): { place: string; country: string } {
  const place = eventName.replace(new RegExp(series.name, 'i'), ' ').replace(/\b20\d\d\b/g, ' ').replace(/\s+/g, ' ').trim()
  const named = EVENT_COUNTRIES.filter(c => new RegExp(`(^|[^\\p{L}])${c.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}([^\\p{L}]|$)`, 'iu').test(place)).sort((a, b) => b.length - a.length)[0]
  return { place, country: named ?? CITIES.find(([rx]) => rx.test(place))?.[1] ?? '' }
}

/** The edition folders a page links to. */
export function foldersIn(series: Series, html: string): string[] {
  const out = [...html.matchAll(/href="([^"#?]+)/g)].map(m => m[1]).filter(h => h.startsWith('/') || scopeOf(h)?.host === series.key)
    .filter(h => !/\.[a-z0-9]{2,5}$/i.test(h.replace(/^https?:\/\/[^/]+/, ''))).map(h => cleanFolder(series, h)).filter(f => f !== null)
  return [...new Set(out)].sort()
}
