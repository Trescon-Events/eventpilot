import { isArchivePath } from './crawl'
import { relPath } from './scope'
import { datesIn, parseRobots, robotsAllows, type PageFacts } from './seo-audit-parse'

/* The event-site audit: what is checked and how it is judged. Pure functions over facts already collected (seo-audit.ts does the network part), so every rule is unit-tested.
   Four results, never mixed up: pass, fail, unknown ("we could not look", never counted as a fail or a pass) and na (does not apply to this site or not yet).
   Nothing here changes a website. */

export type Status = 'pass' | 'fail' | 'unknown' | 'na'
export type Finding = { path: string; detail: string; id: string }     // id = the stable part used by "Fine as it is" and by "new / fixed since last time"
export type Check = { key: string; group: string; label: string; severity: 'high' | 'medium' | 'low'; status: Status; summary: string; fix: string; findings: Finding[]; accepted?: number }

export type AuditPage = { path: string; status: number; movedTo: string | null; inSitemap: boolean; facts: PageFacts | null }
export type Probe = { path: string; status: number; finalPath: string | null; external: boolean }
export type Edition = { name: string; year: number | null; start: string | null; end: string | null; publicDates: string | null; ended: boolean; series?: boolean }     // series = the page of a whole series, not of one event
export type AuditInput = {
  origin: string; base: string                                    // base = the website's home: '/' or, for an edition in a folder, '/philippines/'
  today: string; edition: Edition; pages: AuditPage[]
  robots: { status: number; text: string }
  missingPage: number                                             // status of an address that cannot exist
  variants: { url: string; status: number; finalUrl: string | null }[]   // http / www versions of the home page
  bots: { agent: string; status: number }[]                       // home page visited under each robot's name
  linkProbes: Probe[]                                             // internal links that are not among the pages
  redirects: null | { sources: Probe[]; toggled: Probe[] }        // null = the site's redirect list could not be read
  redirectsWhy: string
  google: null | { path: string; impressions: number; probe: Probe }[]    // addresses Google still shows that are not current pages; null = no Search Console
  googleWhy: string
}

export const slash = (p: string) => (/\.[a-z0-9]{2,5}$/i.test(p) || p.endsWith('/') ? p : p + '/')
const GONE = (s: number) => s === 404 || s === 410
const UNREAD = (s: number) => s === 0 || s === 401 || s === 403 || s === 429
export const SEARCH_BOTS = ['Googlebot', 'Bingbot', 'OAI-SearchBot', 'GPTBot', 'PerplexityBot', 'ClaudeBot']
const HISTORY = /report|past-|previous|archive|highlight|gallery|recap/i
const isArticle = (f: PageFacts) => f.ldTypes.some(t => /^(News|Blog)?(Article|Posting)$/.test(t) || t === 'BlogPosting')
const CTA = /\b(?:apply|register|book|enrol|nominate|submit|buy tickets?|get (?:your )?(?:tickets?|pass(?:es)?))\s+(?:now|today|here)\b|\b(?:registration|applications?|nominations?) (?:is|are) (?:now )?open\b/gi
const plural = (n: number, one: string, many = one + 's') => `${n} ${n === 1 ? one : many}`
const cut = (s: string, n = 140) => (s.length > n ? s.slice(0, n - 1) + '…' : s)

export function runChecks(i: AuditInput): Check[] {
  const out: Check[] = []
  const f = (path: string, detail: string, id = detail): Finding => ({ path, detail: cut(detail, 280), id: cut(id, 280) })
  type Meta = { key: string; group: string; label: string; severity: Check['severity']; fix: string }
  /** unread = things we failed to look at: with no findings that makes the check "unknown", not "pass". */
  const judge = (m: Meta, findings: Finding[], ok: string, unread = 0, bad?: string) => out.push({
    ...m, findings, status: findings.length ? 'fail' : unread ? 'unknown' : 'pass',
    summary: findings.length ? (bad ?? `${plural(findings.length, 'place')} to look at.`) + (unread ? ` ${plural(unread, 'address', 'addresses')} could not be read.` : '') : unread ? `${plural(unread, 'address', 'addresses')} could not be read, so this is not confirmed.` : ok,
  })
  const set = (m: Meta, status: 'unknown' | 'na', summary: string) => out.push({ ...m, status, summary, findings: [] })

  const robots = parseRobots(i.robots.status === 200 ? i.robots.text : '')
  const robotsKnown = i.robots.status === 200 || GONE(i.robots.status)
  const live = i.pages.filter((p): p is AuditPage & { facts: PageFacts } => p.status === 200 && !p.movedTo && !!p.facts)
  const own = (path: string) => relPath(i.base, path), old = (path: string) => isArchivePath(own(path))
  const current = live.filter(p => !old(p.path))
  const shown = current.filter(p => !p.facts.noindex)              // what Google may list for the current edition
  const list = shown.filter(p => p.inSitemap || !i.pages.some(x => x.inSitemap))
  const unread = i.pages.filter(p => UNREAD(p.status)).length
  const home = live.find(p => p.path === i.base)
  const ed = i.edition

  // ---- Can Google and AI search reach the site ----
  const G1 = 'Can Google and AI search read the site'
  const sm = i.pages.filter(p => p.inSitemap), noMap = !sm.length
  if (noMap) judge({ key: 'pages_load', group: G1, label: 'Every page in the sitemap opens', severity: 'high', fix: 'Web team: publish a sitemap.xml that lists every current page.' }, [f(`${i.base}sitemap.xml`, 'there is no sitemap, or it lists no pages of this site')], '')
  else judge({ key: 'pages_load', group: G1, label: 'Every page in the sitemap opens', severity: 'high', fix: 'Restore the page, or redirect its address and take it out of the sitemap.' },
    sm.filter(p => (p.status !== 200 && !UNREAD(p.status)) || p.movedTo).map(p => f(p.path, p.movedTo ? `redirects to ${p.movedTo}` : `answers ${p.status}`)), `All ${sm.length} pages open.`, sm.filter(p => UNREAD(p.status)).length)

  const mBots: Meta = { key: 'bots', group: G1, label: 'Search engines and AI assistants are let in', severity: 'high', fix: 'Web team: check robots.txt, and in Cloudflare keep "Block AI bots" and AI Labyrinth off for this site.' }
  if (!robotsKnown) set(mBots, 'unknown', 'robots.txt could not be read.')
  else {
    const refused = i.bots.filter(b => b.status === 403 || b.status === 401), silent = i.bots.filter(b => b.status !== 200 && !refused.includes(b)).length
    judge(mBots, [...SEARCH_BOTS.filter(b => !robotsAllows(robots, b, i.base)).map(b => f('/robots.txt', `robots.txt tells ${b} to stay away`)), ...refused.map(b => f(i.base, `a visit under the name ${b.agent} was refused`))],
      'robots.txt allows them, and test visits under their names were accepted.', silent)
  }
  const mConf: Meta = { key: 'sitemap_conflict', group: G1, label: 'The sitemap lists only pages Google may show', severity: 'high', fix: 'Web team: take the page out of the sitemap, or lift the block if the page should be in Google.' }
  if (noMap) set(mConf, 'na', 'There is no sitemap to check.')
  else judge(mConf, sm.flatMap(p => [
    ...(p.facts?.noindex ? [f(p.path, p.facts.noindex === 'header' ? 'hidden from Google by a server header (noindex)' : 'hidden from Google (noindex)')] : []),
    ...(robotsKnown && !robotsAllows(robots, 'Googlebot', p.path) ? [f(p.path, 'blocked in robots.txt')] : []),
  ]), 'No listed page is hidden or blocked.', sm.filter(p => UNREAD(p.status)).length + (robotsKnown ? 0 : 1))

  const mNot: Meta = { key: 'not_in_sitemap', group: G1, label: 'Pages people can reach are in the sitemap', severity: 'medium', fix: 'Web team: add the page to the sitemap, or mark it noindex if it is not meant for Google.' }
  if (noMap) set(mNot, 'na', 'There is no sitemap to check.')
  else judge(mNot,
    shown.filter(p => !p.inSitemap && (!p.facts.canonical || samePath(p.facts.canonical, p.path, i.origin))).map(p => f(p.path, 'linked on the site but not in the sitemap')), 'All linked pages are listed.', unread)
  judge({ key: 'canonical', group: G1, label: 'Each page names itself as the main version', severity: 'medium', fix: 'Web team: set the canonical link to the page\'s own address, unless it is a deliberate copy.' },
    list.flatMap(p => !p.facts.canonical ? [f(p.path, 'no canonical link')] : samePath(p.facts.canonical, p.path, i.origin) ? [] : [f(p.path, `points to ${p.facts.canonical}`)]), 'All canonical links are right.', unread)
  const mAddr: Meta = { key: 'one_address', group: G1, label: 'www and http lead to the one main address', severity: 'high', fix: 'Web team: redirect every version to the main https address.' }
  judge(mAddr, i.variants.filter(v => !UNREAD(v.status) && !(v.finalUrl && safeOrigin(v.finalUrl) === i.origin)).map(v => f(i.base, `${v.url} does not lead to ${i.origin}`)), 'They do.', i.variants.filter(v => UNREAD(v.status)).length)
  const mMiss: Meta = { key: 'missing_404', group: G1, label: 'An address that does not exist says so', severity: 'medium', fix: 'Web team: make missing pages answer 404.' }
  judge(mMiss, i.missingPage !== 0 && !GONE(i.missingPage) && !UNREAD(i.missingPage) ? [f(i.base, `a made-up address answered ${i.missingPage} instead of 404`)] : [], 'A made-up address answers "not found", as it should.', UNREAD(i.missingPage) ? 1 : 0)

  // ---- Old addresses ----
  const G2 = 'Old addresses and links'
  const mSlash: Meta = { key: 'redirect_slash', group: G2, label: 'Redirects work with and without the last "/"', severity: 'high', fix: 'Add the missing form under Redirects below (needs an approver). People often type or paste the address without the last "/".' }
  const mTarget: Meta = { key: 'redirect_target', group: G2, label: 'Redirects end on a page that opens', severity: 'high', fix: 'Point the redirect at the page that replaced it.' }
  if (!i.redirects) { set(mSlash, 'unknown', i.redirectsWhy); set(mTarget, 'unknown', i.redirectsWhy) }
  else if (!i.redirects.sources.length) { set(mSlash, 'na', 'The site has no redirects.'); set(mTarget, 'na', 'The site has no redirects.') }
  else {
    judge(mSlash, i.redirects.toggled.filter(p => GONE(p.status)).map(p => f(p.path, `not found, although ${p.path.endsWith('/') ? p.path.slice(0, -1) : p.path + '/'} redirects`, 'no redirect')), `All ${i.redirects.toggled.length} work both ways.`, i.redirects.toggled.filter(p => UNREAD(p.status)).length)
    judge(mTarget, i.redirects.sources.filter(p => p.status >= 300 && !UNREAD(p.status)).map(p => f(p.path, `ends at ${p.finalPath ?? 'nowhere'}, which answers ${p.status}`, 'bad target')), `All ${i.redirects.sources.length} end on a working page.`, i.redirects.sources.filter(p => UNREAD(p.status) && !p.external).length)
  }
  const mGoogle: Meta = { key: 'google_dead', group: G2, label: 'No dead address is still showing in Google', severity: 'high', fix: 'Add a redirect to the closest current page under Redirects below (needs an approver).' }
  if (!i.google) set(mGoogle, 'unknown', i.googleWhy)
  else judge(mGoogle, i.google.filter(g => GONE(g.probe.status)).sort((a, b) => b.impressions - a.impressions).map(g => f(g.path, `not found, but shown ${plural(g.impressions, 'time')} in Google in the last 90 days`, 'dead')), i.google.length ? `All ${i.google.length} older addresses Google showed in the last 90 days still lead somewhere.` : 'Google showed no old addresses in the last 90 days.', i.google.filter(g => UNREAD(g.probe.status)).length)

  const from = new Map<string, string[]>()                          // target path -> pages that link to it
  const utm = new Map<string, string>()
  for (const p of live) for (const h of p.facts.links) {
    const t = internal(h, p.path, i.origin); if (!t) continue
    const k = slash(t.pathname); from.set(k, [...(from.get(k) ?? []), p.path])
    if (/[?&]utm_/i.test(t.search) && !old(p.path)) utm.set(p.path, t.pathname)
  }
  const dead = [...i.linkProbes, ...i.pages.map(p => ({ path: p.path, status: p.status }))].filter(p => GONE(p.status) && from.has(slash(p.path)) && !p.path.startsWith('/cdn-cgi/'))
  judge({ key: 'broken_links', group: G2, label: 'Links between pages work', severity: 'high', fix: 'Web team: correct or remove the link.' },
    dead.flatMap(p => [...new Set(from.get(slash(p.path)))].slice(0, 5).map(src => f(src, `links to ${p.path}, which does not exist`))), 'No broken links between pages.', unread + i.linkProbes.filter(p => UNREAD(p.status) && !p.external).length)
  judge({ key: 'orphans', group: G2, label: 'Every page is linked from another page', severity: 'medium', fix: 'Link to the page from the menu, footer or a related page, or retire it.' },
    list.filter(p => p.path !== i.base && !(from.get(slash(p.path)) ?? []).some(s => s !== p.path && !old(s))).map(p => f(p.path, 'no current page links here')), 'No page is stranded.', unread)
  judge({ key: 'utm_links', group: G2, label: 'Links inside the site carry no campaign tags', severity: 'low', fix: 'Web team: remove the utm_ part. It makes Analytics credit your own page instead of the real source of the visit.' },
    [...utm].map(([p, t]) => f(p, `campaign tag on the link to ${t}`)), 'None found.', unread)

  // ---- This edition ----
  const G3 = 'This edition of the event'
  const mYear: Meta = { key: 'old_year', group: G3, label: 'Titles, descriptions and headings are for this edition', severity: 'high', fix: 'Update the text under Page titles & descriptions below; the web team changes headings on the page.' }
  if (ed.series) set(mYear, 'na', 'This is the page of the series, not of one edition.')
  else if (!ed.year) set(mYear, 'unknown', 'EventPilot does not know the year of this edition: set the event days on the event.')
  else {
    const year = ed.year
    const before = (s: string) => { const y = [...s.matchAll(/(?<!\d)(20\d\d)(?!\d)/g)].map(m => Number(m[1])).filter(y => y >= year - 5); return y.length && y.every(v => v < year) ? Math.max(...y) : null }
    judge(mYear, shown.filter(p => !isArticle(p.facts) && !HISTORY.test(p.path)).flatMap(p => ([['title', p.facts.title], ['description', p.facts.description], ['main heading', p.facts.h1.join(' / ')]] as const).flatMap(([w, s]) => { const y = before(s); return y ? [f(p.path, `${w} says ${y}: "${cut(s, 120)}"`)] : [] })), `None still speaks of an edition before ${year}.`, unread)
  }
  const mCta: Meta = { key: 'expired_cta', group: G3, label: 'No invitation to something that is over', severity: 'high', fix: 'Remove or update the button and the date, or put an "interest" form in its place.' }
  judge(mCta, shown.filter(p => !isArticle(p.facts) && !HISTORY.test(p.path)).flatMap(p => {
    const ctas = [...p.facts.text.matchAll(CTA)]; if (!ctas.length) return []
    if (ed.ended && ed.end) return [f(p.path, `says "${ctas[0][0]}", but the event finished on ${ed.end}`, 'event over')]
    const dates = datesIn(p.facts.text); if (!dates.length || dates.some(d => d.iso >= i.today)) return []
    const near = dates.find(d => ctas.some(c => Math.abs((c.index ?? 0) - d.end) < 300))
    return near ? [f(p.path, `says "${ctas[0][0]}" next to ${near.raw}, which has passed`)] : []
  }), 'None found.', unread)

  const mEvent: Meta = { key: 'event_data', group: G3, label: 'Google is told the event\'s name, dates and place', severity: 'high', fix: 'Web team: add Event structured data to the home page with the exact days, venue and registration link. Google can then list it as an event.' }
  const evs = current.flatMap(p => p.facts.ldEvents.map(e => ({ path: p.path, ...e })))
  const daysOnSite = !!ed.start && !!home && datesIn(home.facts.text).some(d => d.iso === ed.end || d.iso === ed.start)
  const soon = !!ed.start && Date.parse(ed.start) - Date.parse(i.today) < 120 * 86_400_000
  if (ed.series) set(mEvent, 'na', 'This is the page of the series. Each edition gives its own event details.')
  else if (ed.ended) set(mEvent, 'na', 'This edition is over.')
  else if (!home) set(mEvent, 'unknown', 'The home page could not be read.')
  else if (evs.length && !ed.start) set(mEvent, 'unknown', 'The site has event data, but EventPilot has no event days to compare it with.')
  else if (evs.length) {
    const right = evs.some(e => e.start === ed.start && (!e.end || e.end === ed.end))
    judge(mEvent, right ? [] : evs.slice(0, 5).map(e => f(e.path, `says ${e.start ?? 'no start date'}${e.end && e.end !== e.start ? ` to ${e.end}` : ''}; EventPilot has ${ed.start}${ed.end !== ed.start ? ` to ${ed.end}` : ''}`)), 'Present, and the dates match EventPilot.')
  }
  else if (!ed.start) set(mEvent, 'na', 'Not yet: EventPilot has no confirmed event days, and this data needs exact days.')
  else if (!daysOnSite && !soon) set(mEvent, 'na', `Not yet: the home page does not give the exact days (${ed.publicDates ?? ed.start}). Add this data when they are announced on the site.`)
  else judge(mEvent, [f(i.base, 'no Event structured data', 'missing')], '')
  const mOrg: Meta = { key: 'org_data', group: G3, label: 'Google is told who runs the site', severity: 'medium', fix: 'Fill in Organization data below (needs an approver).' }
  if (!home) set(mOrg, 'unknown', 'The home page could not be read.')
  else judge(mOrg, home.facts.ldTypes.some(t => /Organization$/.test(t)) ? [] : [f(i.base, 'no Organization structured data on the home page', 'missing')], 'Present on the home page.')
  const mLd: Meta = { key: 'data_broken', group: G3, label: 'Structured data can be read', severity: 'medium', fix: 'Web team: correct the JSON-LD block; Google ignores one with an error.' }
  judge(mLd, shown.filter(p => p.facts.ldBroken).map(p => f(p.path, 'a structured data block has an error')), 'No errors.', unread)
  const mArch: Meta = { key: 'archive', group: G3, label: 'Past editions do not compete with this one', severity: 'medium', fix: 'Web team: mark archived pages noindex, so people searching for the event land on the current edition.' }
  const arch = live.filter(p => old(p.path))
  if (!arch.length) set(mArch, 'na', 'No archived edition was found on this site.')
  else judge(mArch, arch.filter(p => !p.facts.noindex).map(p => f(p.path, 'an archived page that Google may still show')), `${plural(arch.length, 'archived page')} looked at, all kept out of Google.`)

  // ---- Page quality ----
  const G4 = 'How each page looks in search'
  const here = 'Change it under Page titles & descriptions below.'
  judge({ key: 'title', group: G4, label: 'Every page has a title of a good length', severity: 'medium', fix: here }, list.flatMap(p => { const n = p.facts.title.length; return !n ? [f(p.path, 'no title')] : n > 65 ? [f(p.path, `${n} characters, may be cut off in Google`, 'too long')] : n < 15 ? [f(p.path, `only "${p.facts.title}"`)] : [] }), 'All fine.', unread)
  judge({ key: 'description', group: G4, label: 'Every page has a description of a good length', severity: 'medium', fix: here }, list.flatMap(p => { const n = p.facts.description.length; return !n ? [f(p.path, 'no description')] : n > 165 ? [f(p.path, `${n} characters, may be cut off in Google`, 'too long')] : [] }), 'All fine.', unread)
  // A description that never mentions its own page but names another one was most likely copied from there.
  const words = (s: string) => [...new Set(s.toLowerCase().match(/[a-z]{4,}/g) ?? [])], stem = (w: string) => w.replace(/s$/, '')
  const usual = new Map<string, number>(); for (const p of list) for (const w of words(p.facts.title)) usual.set(stem(w), (usual.get(stem(w)) ?? 0) + 1)
  const about = (p: { path: string; facts: PageFacts }) => words(`${own(p.path)} ${p.facts.title} ${p.facts.h1.join(' ')}`).map(stem).filter(w => (usual.get(w) ?? 0) <= list.length / 3)
  const single = new Map(list.filter(p => /^\/[a-z]{6,}\/$/.test(own(p.path))).map(p => [stem(own(p.path).slice(1, -1)), p.path]))
  judge({ key: 'description_fits', group: G4, label: 'Each description is about its own page', severity: 'medium', fix: here }, list.filter(p => p.path !== i.base && !isArticle(p.facts) && p.facts.description).flatMap(p => {
    const d = words(p.facts.description).map(stem), mine = about(p); if (!mine.length || mine.some(w => d.includes(w))) return []
    const other = d.map(w => single.get(w)).find(x => x && x !== p.path)
    return other ? [f(p.path, `seems to describe ${other}: "${cut(p.facts.description, 120)}"`)] : []
  }), 'All fit.', unread)
  const same = (what: string, get: (x: PageFacts) => string) => { const m = new Map<string, string[]>(); for (const p of list) { const v = get(p.facts).trim(); if (v) m.set(v, [...(m.get(v) ?? []), p.path]) } return [...m].filter(([, v]) => v.length > 1).map(([v, ps]) => f(ps[0], `same ${what} as ${ps.slice(1, 6).join(', ')}${ps.length > 6 ? ' and more' : ''}: "${cut(v, 90)}"`)) }
  judge({ key: 'duplicates', group: G4, label: 'No two pages say the same thing', severity: 'medium', fix: 'Give each page its own text, or merge the pages and redirect one to the other.' }, [...same('title', x => x.title), ...same('description', x => x.description), ...same('main heading', x => x.h1[0] ?? '')], 'All different.', unread)
  judge({ key: 'h1', group: G4, label: 'Every page has one main heading', severity: 'medium', fix: 'Web team: keep one H1 heading per page.' }, list.flatMap(p => p.facts.h1.length === 1 ? [] : [f(p.path, p.facts.h1.length ? `${p.facts.h1.length} main headings` : 'no main heading')]), 'All fine.', unread)
  judge({ key: 'typing_slips', group: G4, label: 'No typing slips in titles and headings', severity: 'medium', fix: 'Correct the text (a missing space after the year, or filler text).' }, list.flatMap(p => [p.facts.title, p.facts.description, ...p.facts.h1].filter(s => /(?<!\d)20\d\d[a-z]{2,}|lorem ipsum/i.test(s)).slice(0, 1).map(s => f(p.path, `"${cut(s, 120)}"`))), 'None found.', unread)
  judge({ key: 'share_image', group: G4, label: 'Every page has a picture for sharing', severity: 'low', fix: 'Web team: set a social image (og:image).' }, list.filter(p => !p.facts.ogImage).map(p => f(p.path, 'no share picture')), 'All fine.', unread)
  judge({ key: 'image_alt', group: G4, label: 'Pictures are described for Google and screen readers', severity: 'low', fix: 'Web team: add alt text. For sponsor and partner logos the company name is enough.' }, list.filter(p => p.facts.imagesNoAlt + p.facts.imagesCodeAlt).sort((a, b) => b.facts.imagesNoAlt + b.facts.imagesCodeAlt - a.facts.imagesNoAlt - a.facts.imagesCodeAlt).map(p => f(p.path, [p.facts.imagesNoAlt && `${p.facts.imagesNoAlt} without a description`, p.facts.imagesCodeAlt && `${p.facts.imagesCodeAlt} described only by a file name, a number or a phrase used on many pictures`].filter(Boolean).join(', ') + ` (of ${plural(p.facts.images, 'picture')})`, 'alt')), 'All fine.', unread)
  return out
}

const safeOrigin = (u: string) => { try { return new URL(u).origin } catch { return '' } }
const bare = (h: string) => h.replace(/^www\./, '')
/** An <a href> as an address on this site, or null (other sites, mailto:, #anchors, files such as PDFs are left out by the caller). */
export function internal(href: string, base: string, origin: string): URL | null {
  if (/^(#|mailto:|tel:|javascript:|data:)/i.test(href)) return null
  try { const u = new URL(href, origin + base); return /^https?:$/.test(u.protocol) && bare(u.hostname) === bare(new URL(origin).hostname) ? u : null } catch { return null }
}
function samePath(href: string, path: string, origin: string): boolean {
  try { const u = new URL(href, origin + path); return u.origin === origin && slash(u.pathname) === slash(path) } catch { return false }
}

export type Tally = { fail: number; high: number; pass: number; unknown: number; na: number }
export const tally = (cs: Check[]): Tally => ({ fail: cs.filter(c => c.status === 'fail').length, high: cs.filter(c => c.status === 'fail' && c.severity === 'high').length, pass: cs.filter(c => c.status === 'pass').length, unknown: cs.filter(c => c.status === 'unknown').length, na: cs.filter(c => c.status === 'na').length })

export const findingKey = (check: string, x: Finding) => `${x.path}|seo:${check}|${x.id}`
/** Drops the findings somebody marked "Fine as it is"; a check left with none passes. */
export function applyAccepted(checks: Check[], accepted: Set<string>): Check[] {
  return checks.map(c => {
    const left = c.findings.filter(x => !accepted.has(findingKey(c.key, x))), n = c.findings.length - left.length
    if (!n) return c
    return { ...c, findings: left, accepted: n, ...(left.length ? { summary: `${plural(left.length, 'place')} to look at.` } : { status: 'pass' as const, summary: 'Everything found was marked as fine.' }) }
  })
}
export function compareRuns(before: Check[] | null, now: Check[]): { fresh: string[]; fixed: number } {
  if (!before) return { fresh: [], fixed: 0 }
  const keys = (cs: Check[]) => new Set(cs.flatMap(c => c.findings.map(x => findingKey(c.key, x))))
  const a = keys(before), b = keys(now)
  // A check that could not be looked at this time says nothing about whether its old findings are fixed; a check that was not run before cannot have "new" ones.
  const was = new Map(before.map(c => [`seo:${c.key}`, c.status])), is = new Map(now.map(c => [`seo:${c.key}`, c.status]))
  const ck = (k: string) => k.split('|')[1]
  return { fresh: [...b].filter(k => !a.has(k) && ['pass', 'fail'].includes(was.get(ck(k)) ?? '')), fixed: [...a].filter(k => !b.has(k) && ['pass', 'fail'].includes(is.get(ck(k)) ?? '')).length }
}

/* ---- Search opportunities (Search Console): ideas, not faults ---- */
export type QueryRow = { key: string; clicks: number; impressions: number; ctr: number; position: number }
export type Opportunity = QueryRow & { why: string }
export function opportunities(rows: QueryRow[], year: number | null): Opportunity[] {
  return rows.flatMap(r => {
    const next = year && r.key.includes(String(year)) ? ` People are searching for ${year}.` : ''
    if (r.impressions >= 20 && r.position > 7.5 && r.position <= 20) return [{ ...r, why: `Around position ${Math.round(r.position)}: a clearer page on this could reach the first results.${next}` }]
    if (r.impressions >= 100 && r.position <= 7.5 && r.ctr < 0.01) return [{ ...r, why: `Shown high up but rarely clicked: improve the title and description.${next}` }]
    return []
  }).sort((a, b) => b.impressions - a.impressions).slice(0, 15)
}
