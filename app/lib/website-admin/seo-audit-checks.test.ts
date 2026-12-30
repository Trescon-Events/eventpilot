import test from 'node:test'
import assert from 'node:assert/strict'
import { datesIn, parsePage, parseRedirects, parseRobots, robotsAllows } from './seo-audit-parse'
import { applyAccepted, compareRuns, opportunities, runChecks, type AuditInput, type AuditPage } from './seo-audit-checks'

const O = 'https://example.com'
const html = (x: { title?: string; desc?: string; h1?: string; body?: string; head?: string; canon?: string } = {}, path = '/') => `<html><head><title>${x.title ?? `A good long title for ${path}`}</title><meta content="${x.desc ?? `Description of ${path}`}" name="description"><meta property="og:image" content="/a.png"><link href="${x.canon ?? O + path}" rel="canonical">${x.head ?? ''}</head><body><main><h1>${x.h1 ?? `Heading ${path}`}</h1>${x.body ?? ''}</main></body></html>`
const page = (path: string, x: Parameters<typeof html>[0] = {}, o: Partial<AuditPage> = {}, xr: string | null = null): AuditPage => ({ path, status: 200, movedTo: null, inSitemap: true, facts: parsePage(html(x, path), xr), ...o })
const org = '<script type="application/ld+json">{"@type":"Organization","name":"X"}</script>'
const base = (o: Partial<AuditInput> = {}): AuditInput => ({
  origin: O, base: '/', today: '2026-12-30', edition: { name: 'Summit 2027', year: 2027, start: '2027-05-24', end: '2027-05-25', publicDates: '24–25 May 2027', ended: false },
  pages: [page('/', { head: org, body: '<a href="/about/">a</a>' }), page('/about/', { body: '<a href="/">home</a>' })],
  robots: { status: 200, text: 'User-agent: *\nAllow: /' }, missingPage: 404, variants: [{ url: 'http://example.com/', status: 200, finalUrl: O + '/' }], bots: [{ agent: 'GPTBot', status: 200 }],
  linkProbes: [], redirects: { sources: [], toggled: [] }, redirectsWhy: '', google: [], googleWhy: '', ...o,
})
const get = (i: AuditInput, k: string) => { const c = runChecks(i).find(x => x.key === k); assert.ok(c, k); return c }

test('a healthy site has nothing to fix, and the undated event data waits', () => {
  assert.deepEqual(runChecks(base()).filter(c => c.status === 'fail' || c.status === 'unknown').map(c => c.key), [])
  assert.equal(get(base(), 'event_data').status, 'na')
})
test('old year: current pages only, not articles, reports or a line that also names this edition', () => {
  const pages = [...base().pages, page('/agenda/', { desc: 'Agenda of Summit 2026' }), page('/news-item/', { title: 'Summit 2025 announced', head: '<script type="application/ld+json">{"@type":"NewsArticle"}</script>' }), page('/post-show-report/', { title: 'Post show report 2026' }), page('/sponsors/', { desc: 'After 2026, join Summit 2027' }), page('/history/', { desc: 'Founded in 2004' })]
  const c = get(base({ pages }), 'old_year')
  assert.deepEqual(c.findings.map(f => f.path), ['/agenda/'])
  assert.equal(get(base({ edition: { ...base().edition, year: null } }), 'old_year').status, 'unknown')
})
test('expired invitation: past date beside "Apply now", and any invitation after the event', () => {
  const p = [...base().pages, page('/cup/', { body: '<p>Sao Paulo 9 December 2025</p><a>Apply now</a>' }), page('/next/', { body: '<p>9 December 2025</p><p>24-25 May 2027</p><a>Apply now</a>' })]
  assert.deepEqual(get(base({ pages: p }), 'expired_cta').findings.map(f => f.path), ['/cup/'])
  const over = { ...base().edition, ended: true }
  assert.equal(get(base({ pages: p, edition: over }), 'expired_cta').findings.length, 2)
  assert.equal(get(base({ edition: over }), 'event_data').status, 'na')
})
test('event data: compared with the event record; required once the days are on the site', () => {
  const ld = (d: string) => `${org}<script type="application/ld+json">{"@graph":[{"@type":"BusinessEvent","name":"S","startDate":"${d}T09:00","endDate":"2027-05-25"}]}</script>`
  assert.equal(get(base({ pages: [page('/', { head: ld('2027-05-24') })] }), 'event_data').status, 'pass')
  assert.equal(get(base({ pages: [page('/', { head: ld('2026-05-11') })] }), 'event_data').status, 'fail')
  assert.equal(get(base({ pages: [page('/', { body: '24–25 May 2027' })] }), 'event_data').status, 'fail')
})
test('noindex in a page or a header, and robots.txt, against the sitemap', () => {
  const pages = [...base().pages, page('/a/', { head: '<meta content="noindex, follow" name="robots">' }), page('/b/', {}, {}, 'noindex'), page('/search/')]
  assert.deepEqual(get(base({ pages, robots: { status: 200, text: 'User-agent: *\nDisallow: /search/' } }), 'sitemap_conflict').findings.map(f => f.path), ['/a/', '/b/', '/search/'])
})
test('redirects: the other form of the address must work too; an unreadable list is unknown', () => {
  const pr = (path: string, status: number) => ({ path, status, finalPath: '/x/', external: false })
  assert.deepEqual(get(base({ redirects: { sources: [pr('/get-involved/', 200)], toggled: [pr('/get-involved', 404)] } }), 'redirect_slash').findings.map(f => f.path), ['/get-involved'])
  assert.equal(get(base({ redirects: { sources: [pr('/a/', 200)], toggled: [pr('/a', 0)] } }), 'redirect_slash').status, 'unknown')
  assert.equal(get(base({ redirects: null, redirectsWhy: 'why' }), 'redirect_target').status, 'unknown')
})
test('pages that could not be read never count as fine', () => {
  const i = base({ pages: [...base().pages, page('/x/', {}, { status: 403, facts: null })] })
  assert.equal(get(i, 'title').status, 'unknown'); assert.equal(get(i, 'pages_load').status, 'unknown')
})
test('links: broken, stranded, campaign tags; archives', () => {
  const pages = [page('/', { head: org, body: '<a href="/gone">x</a><a href="/about/?utm_source=blog">y</a><a href="https://other.com/z">z</a>' }), page('/about/'), page('/lost/'), page('/2026/', {}, { inSitemap: false })]
  const i = base({ pages, linkProbes: [{ path: '/gone', status: 404, finalPath: null, external: false }] })
  assert.deepEqual(get(i, 'broken_links').findings.map(f => f.path), ['/'])
  assert.deepEqual(get(i, 'orphans').findings.map(f => f.path), ['/lost/'])
  assert.equal(get(i, 'utm_links').findings.length, 1)
  assert.deepEqual(get(i, 'archive').findings.map(f => f.path), ['/2026/'])
})
test('accepted findings drop out; new and fixed since last time', () => {
  const a = runChecks(base({ pages: [page('/', { title: '' }), page('/a/', { title: '' })] })), b = runChecks(base({ pages: [page('/a/', { title: '' }), page('/b/', { title: '' })] }))
  const t = compareRuns(a, b)
  assert.ok(t.fresh.includes('/b/|seo:title|no title')); assert.ok(!t.fresh.includes('/a/|seo:title|no title')); assert.ok(t.fixed >= 1)
  const c = applyAccepted(b, new Set(['/a/|seo:title|no title', '/b/|seo:title|no title'])).find(x => x.key === 'title')
  assert.equal(c?.status, 'pass'); assert.equal(c?.accepted, 2)
})
test('readers: robots groups, redirect file, dates, image descriptions', () => {
  const g = parseRobots('User-agent: GPTBot\nUser-agent: CCBot\nDisallow: /\n\nUser-agent: *\nDisallow: /p/\nAllow: /p/ok$')
  assert.equal(robotsAllows(g, 'GPTBot', '/'), false); assert.equal(robotsAllows(g, 'Googlebot', '/'), true); assert.equal(robotsAllows(g, 'Googlebot', '/p/x'), false); assert.equal(robotsAllows(g, 'Googlebot', '/p/ok'), true)
  assert.deepEqual(parseRedirects('# c\n/a/ /b/ 301\n/c /d'), [{ from: '/a/', to: '/b/', code: 301 }, { from: '/c', to: '/d', code: 302 }])
  assert.deepEqual(datesIn('on 12 and 13 May 2025; December 9, 2025; May 2027').map(d => d.iso), ['2025-05-13', '2025-12-09'])
  const f = parsePage('<img src="a>b"><img alt="" src="c"><script>var x="<img>"</script><script type="application/ld+json">{bad</script>', null)
  assert.equal(parsePage(Array.from({ length: 12 }, (_, n) => `<img alt="Partner logo" src="${n}">`).join(''), null).imagesCodeAlt, 12)
  assert.equal(f.images, 2); assert.equal(f.imagesNoAlt, 1); assert.equal(f.ldBroken, true)
})
test('opportunities: page two, or seen but not clicked', () => {
  const r = (key: string, impressions: number, position: number, ctr = 0.05) => ({ key, impressions, position, ctr, clicks: 1 })
  assert.deepEqual(opportunities([r('fintech events 2027', 200, 14), r('tiny', 3, 12), r('brand', 500, 1.2, 0.4), r('seen', 300, 3, 0.001)], 2027).map(o => o.key), ['seen', 'fintech events 2027'])
})
test('a description copied from another page, and pictures described by file numbers', () => {
  const amb = 'Discover the key ambassadors of the summit, leaders in technology'
  const pages = [...base().pages, page('/ambassadors/', { title: 'Ambassadors of the event', desc: amb }), page('/nearby-accommodations/', { title: 'Nearby accommodations', h1: 'Nearby accommodations', desc: amb + ' today', body: '<img alt="1792516207717 fe9843c4 c0a0 4636" src="a"><img alt="Visa" src="b">' })]
  assert.deepEqual(get(base({ pages }), 'description_fits').findings.map(f => f.path), ['/nearby-accommodations/'])
  assert.match(get(base({ pages }), 'image_alt').findings[0].detail, /^1 described only by a file name, a number or a phrase used on many pictures \(of 2 pictures\)$/)
})
test('an edition in a folder is judged from its own home page, not the domain\'s', () => {
  const at = (p: Partial<AuditInput> = {}) => base({ base: '/philippines/', pages: [page('/philippines/', { head: org, body: '<a href="/philippines/about/">a</a><a href="/malaysia/">m</a>' }), page('/philippines/about/', { body: '<a href="/philippines/">home</a>' })], ...p })
  assert.deepEqual(runChecks(at()).filter(c => c.status === 'fail' || c.status === 'unknown').map(c => c.key), [])
  const gone = at({ linkProbes: [{ path: '/malaysia/', status: 404, finalPath: '/malaysia/', external: false }] })
  assert.deepEqual(get(gone, 'broken_links').findings.map(f => f.path), ['/philippines/'])
  assert.equal(get(at({ robots: { status: 200, text: 'User-agent: *\nDisallow: /philippines/' } }), 'bots').status, 'fail')
  const arch = at({ pages: [...at().pages, page('/philippines/2026/', {}, { inSitemap: false })] })
  assert.deepEqual(get(arch, 'archive').findings.map(f => f.path), ['/philippines/2026/'])
})
