import { strictEventDays } from '@/app/lib/events/event-days'
import { adsDetail } from '@/app/lib/google-ads/reports'
import { getUrl, sitemapUrls, visibleText } from './crawl'
import { oldAddresses, titleFixes } from './google-suggest'
import { isPolicyPath } from './seo-overrides'
import type { Series } from './profiles-list'
import { siteProfile } from './profiles'
import { homeUrl, inScope, scopeOf } from './scope'
import { datesIn } from './seo-audit-parse'
import type { AuditInput } from './seo-audit-checks'
import { runAudit } from './seo-audit'
import type { AdsLook, CookiesLook, FormsLook, GoogleLook, Now, Tool } from './setup-flow'
import type { Ctx } from './setup-store'
import { editionUrl, suggestPlace } from './site-details'
import { findWebsite } from './site-register'
import { KIND_NAME, kindOf, USUAL } from './site-forms'
import { runForms } from './site-forms-store'
import { siteByAnchor, siteScope } from './sites'
import { scanWebsite, TAG_TYPES, type TagType } from './tracking'
import { asRegister, TRACKING_KIND } from './tracking-register'
import { liveVersion } from './versions'

/* The guided setup, reading part: what each step shows comes from the website, the Staff Portal and the settings of the series. Nothing here changes anything on a website. */

/** The proxy in front of EventPilot gives up after 100 seconds. Each reading stops well before that; what was not reached is said, and "Look again" reads it. */
const FORMS_MS = 45_000, GOOGLE_MS = 50_000, MAP_MS = 15_000
/** What the tools are for, in words anybody understands. */
const PURPOSE: Record<TagType, string> = { ga4: 'Counts visits', gtm: 'Loads the other tools after consent', linkedin: 'Measures LinkedIn ads', google_ads: 'Measures Google ads', meta: 'Measures Facebook and Instagram ads', clarity: 'Records how visitors use the pages', hubspot: 'Recognises contacts from HubSpot', other: 'Loads a script from another company' }
const PRODUCT: Record<TagType, string> = { ga4: 'Google Analytics', gtm: 'Google Tag Manager', linkedin: 'LinkedIn', google_ads: 'Google Ads', meta: 'Meta (Facebook)', clarity: 'Microsoft Clarity', hubspot: 'HubSpot tracking', other: 'Unknown tool' }

export type WebsiteLook = { folder: string; title: string; pages: number; dates: 'same' | 'different' | 'none' | 'unknown'; siteDates: string[]; place: { place: string; sure: boolean } }
export async function lookAtWebsite(series: Series, link: string, event: Ctx['event'], country: string): Promise<WebsiteLook | { error: string }> {
  const w = await findWebsite(series, link); if ('error' in w) return w
  const url = editionUrl(series, w.folder), scope = scopeOf(url)!, [html, map] = await Promise.all([getUrl(url).then(r => (r.ok ? r.text() : '')).catch(() => ''), sitemapUrls(scope, Date.now() + MAP_MS).catch(() => [])])
  const text = visibleText(html), whole = html.replace(/<script[\s\S]*?<\/script>/gi, ' ').replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&ndash;/g, '–').replace(/\s+/g, ' '), { start, end } = strictEventDays(event), year = start?.slice(0, 4), found = [...new Set(datesIn(whole).map(d => d.iso))].sort()
  const near = found.filter(d => !year || d.slice(0, 4) >= year)
  return { folder: w.folder, title: w.title, pages: map.length, siteDates: near, dates: !html ? 'unknown' : !start ? 'unknown' : found.includes(start) || (!!end && found.includes(end)) ? 'same' : near.length ? 'different' : 'none', place: suggestPlace(country, [event.name, w.title, text, whole]) }
}

const named = (type: TagType, id: string) => (type === 'other' ? id : PRODUCT[type])
export async function lookAtCookies(c: Ctx): Promise<CookiesLook> {
  const scope = await siteScope((await siteByAnchor(c.event.id))?.siteUrl); if (!scope) throw new Error('The website is not registered yet.')
  const [home, own, scan] = await Promise.all([liveVersion(c.homeId, TRACKING_KIND), liveVersion(c.event.id, TRACKING_KIND), scanWebsite(homeUrl(scope))]), series = asRegister(home?.snapshot).tags, mine = asRegister(own?.snapshot).tags, out = new Map<string, Tool>()
  const add = (type: TagType, id: string, label: string, consent: Tool['consent'], status: Tool['status']) => { const key = `${type}|${id}`, direct = scan.found.some(f => f.direct && f.type === type && f.id === id); if (!out.has(key)) out.set(key, { key, type, id, label, purpose: PURPOSE[type], consent, status, ...(direct ? { direct } : {}) }) }
  for (const t of mine) add(t.type, t.id, t.type === 'other' ? t.label : named(t.type, t.id), t.consent, 'live')
  // The shared banner loads the tools of the series, so they belong to this website the moment the banner is on.
  for (const t of series) add(t.type, t.id, t.type === 'other' ? t.label : named(t.type, t.id), t.consent, 'series')
  for (const f of scan.found) add(f.type, f.id, named(f.type, f.id), TAG_TYPES.find(t => t.type === f.type)!.consent, 'ask')
  return { at: new Date().toISOString(), tools: [...out.values()], note: scan.error ? 'EventPilot could not read every tool on the home page. The tools of the series are shown, and the home page is read again at the end.' : !series.length ? 'The series has no approved list yet, so every tool needs your choice.' : '' }
}

export async function lookAtForms(c: Ctx): Promise<FormsLook> {
  const r = await runForms(c.event.id, FORMS_MS); if ('error' in r) throw new Error(r.error)
  const hidden = r.hidden ?? [], name = new Map(r.forms.map(f => [f.id, f.name])), site = (await siteProfile(c.event.id))?.name ?? ''
  const kinds = new Set(r.forms.map(f => f.kind)), at = (await siteScope((await siteByAnchor(c.event.id))?.siteUrl))?.base ?? '/'
  return {
    at: r.at, pages: r.pages,
    forms: r.forms.filter(f => f.ours).map(f => ({ id: f.id, name: f.kind === 'other' ? f.name : KIND_NAME[f.kind], pages: f.pages, problems: [...(f.problem ? [{ title: f.problem, todo: 'Check the form in HubSpot, then look again here.' }] : []), ...f.findings.filter(x => x.level === 'fix').map(x => ({ title: x.title, todo: x.todo }))] })),
    hidden: hidden.map(h => ({ path: h.path, title: h.title.replace(new RegExp(`\\s*[|–-]?\\s*${site.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}.*$`, 'i'), '').trim() || h.path.slice(at.length - 1), form: h.forms.map(id => name.get(id)).find(Boolean) ?? null, expected: /onboarding|registration/.test(h.path) })),
    missing: USUAL.filter(k => !kinds.has(k) && !hidden.some(h => kindOf(h.path) === k)).map(k => KIND_NAME[k]),
    note: [r.cut ? 'Time ran out before every page was read. Look again to see the rest.' : '', r.namesRead ? '' : 'HubSpot did not give the names of the forms, so a few checks were left out.'].filter(Boolean).join(' '),
  }
}

export async function lookAtGoogle(c: Ctx, now: Now): Promise<GoogleLook> {
  let got: AuditInput | null = null
  const r = await runAudit(c.event.id, i => { got = i }, GOOGLE_MS); if ('error' in r) throw new Error(r.error)
  const i = got as AuditInput | null, scope = await siteScope((await siteByAnchor(c.event.id))?.siteUrl); if (!i || !scope) throw new Error('The website could not be read.')
  const home = i.pages.find(p => p.path === i.base)?.facts, { list, paths } = oldAddresses(i, now.seo.redirects, p => inScope(scope, p)), site = (await siteProfile(c.event.id))?.name ?? c.event.name
  // Where the address of a policy leads is for an administrator to decide, so it is named and not offered. The event and the organization EventPilot itself adds are not the website's own.
  const policies = list.filter(o => isPolicyPath(o.from)).map(o => o.from)
  return { at: r.at, pages: r.pages, ownEvent: !now.seo.event && i.pages.some(p => !!p.facts?.ldEvents.length), ownOrg: !now.seo.org && !!home?.ldTypes.some(t => /Organization$/.test(t)), titles: titleFixes(i, site).filter(t => !now.seo.titles.includes(t.path)), old: list.filter(o => !isPolicyPath(o.from)), paths, note: [i.google ? '' : 'EventPilot can’t reach Google right now, so old addresses only Google knows are missing. You can continue.', policies.length ? `${policies.join(', ')} no longer opens and belongs to the policies. Only an administrator decides where that leads, so tell one.` : ''].filter(Boolean).join(' ') }
}

/** Can EventPilot really open the ads account? Only a question to Google Ads; nothing in the account is changed. */
export async function lookAtAds(now: Now): Promise<AdsLook> {
  const at = new Date().toISOString(), account = now.ads.account
  if (!account) return { at, account, readable: false, why: 'The series has no Google Ads account in EventPilot yet.' }
  if (!now.ads.connected) return { at, account, readable: false, why: 'Google Ads is not connected to EventPilot.' }
  const d = await adsDetail(account, 7, []).catch(() => ({ error: '' }))
  return 'error' in d ? { at, account, readable: false, why: 'EventPilot can’t read the Google Ads account right now.' } : { at, account, readable: true, why: '' }
}

/** The banner exactly as visitors get it: the files that run on the live series website, not a copy of the wording kept here. */
export async function bannerFiles(series: Series): Promise<{ js: string; css: string } | null> {
  const read = async (name: string, mark: string) => { const r = await getUrl(`https://${series.key}/_site/${name}`), t = r.ok ? await r.text() : ''; return t.includes(mark) && t.length < 200_000 ? t : '' }
  try { const [js, css] = await Promise.all([read('setup.js', 'site-consent'), read('setup.css', '#site-consent')]); return js && css ? { js, css } : null } catch { return null }
}
