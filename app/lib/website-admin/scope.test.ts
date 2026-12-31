import test from 'node:test'
import assert from 'node:assert/strict'
import { ga4SiteFilter, gscSiteFilter, homeUrl, inScope, relPath, scopeOf, siteKey, ownPage } from './scope'
import { profileForUrl } from './profiles-list'
import { buildUtm } from './utm'

const W = 'https://worldaishow.com'
const ALL = [W, `${W}/philippines/`, `${W}/malaysia`, `${W}/mumbai/enterprise/`, 'https://dubaifintechsummit.com']

test('a website with its own domain: same filters as before folders existed', () => {
  const s = scopeOf('https://dubaifintechsummit.com', ALL)!
  assert.deepEqual(s, { origin: 'https://dubaifintechsummit.com', host: 'dubaifintechsummit.com', base: '/', without: [] })
  assert.deepEqual(ga4SiteFilter(s), { filter: { fieldName: 'hostName', stringFilter: { matchType: 'EXACT', value: 'dubaifintechsummit.com' } } })
  assert.deepEqual(gscSiteFilter(s), {})
  assert.equal(homeUrl(s), 'https://dubaifintechsummit.com/')
  assert.ok(inScope(s, '/') && inScope(s, '/2026/x/') && inScope(s, '/a'))
  assert.equal(relPath('/', '/a/b/'), '/a/b/')
})
test('an edition in a folder: its own pages only, not a neighbour with a similar name', () => {
  const s = scopeOf(`${W}/malaysia`, ALL)!
  assert.equal(s.base, '/malaysia/'); assert.equal(siteKey(s), 'worldaishow.com/malaysia'); assert.equal(homeUrl(s), `${W}/malaysia/`)
  for (const p of ['/malaysia', '/malaysia/', '/malaysia/speakers/']) assert.ok(inScope(s, p), p)
  for (const p of ['/', '/malaysia2026/', '/malaysia2027/a/', '/philippines/malaysia/']) assert.ok(!inScope(s, p), p)
  assert.equal(relPath(s.base, '/malaysia/speakers/'), '/speakers/'); assert.equal(relPath(s.base, '/malaysia'), '/'); assert.equal(relPath(s.base, '/philippines/'), '/philippines/')
})
test('the series page leaves out the editions that are registered on their own', () => {
  const s = scopeOf('https://www.worldaishow.com/', ALL)!
  assert.deepEqual(s.without, ['/malaysia/', '/mumbai/enterprise/', '/philippines/'])
  assert.ok(inScope(s, '/') && inScope(s, '/blog/x/') && inScope(s, '/mumbai/') && inScope(s, '/malaysia2026/'))
  assert.ok(!inScope(s, '/philippines') && !inScope(s, '/mumbai/enterprise/a/'))
  assert.equal((ga4SiteFilter(s) as { andGroup: { expressions: unknown[] } }).andGroup.expressions.length, 4)
})
test('Search Console patterns match the same addresses as inScope', () => {
  type F = { dimensionFilterGroups: { filters: { operator: string; expression: string }[] }[] }
  const filters = (u: string) => (gscSiteFilter(scopeOf(u, ALL)!) as F).dimensionFilterGroups[0].filters
  const my = filters(`${W}/malaysia/`); assert.equal(my.length, 1); assert.equal(my[0].operator, 'includingRegex')
  const re = new RegExp(my[0].expression)
  for (const u of [`${W}/malaysia`, `${W}/malaysia/a/`, `http://www.worldaishow.com/malaysia/?x=1`]) assert.ok(re.test(u), u)
  for (const u of [`${W}/malaysia2026/`, `${W}/`, 'https://worldaishowxcom/malaysia/', `${W}/philippines/malaysia/`]) assert.ok(!re.test(u), u)
  const out = filters(W); assert.equal(out[0].operator, 'excludingRegex')
  assert.ok(new RegExp(out[0].expression).test(`${W}/mumbai/enterprise/`) && !new RegExp(out[0].expression).test(`${W}/mumbai/`))
})
test('settings are found by domain and folder, never by domain alone', () => {
  assert.equal(profileForUrl('https://www.dubaifintechsummit.com/')?.short, 'DFS')
  assert.equal(profileForUrl('https://dubaifamilywealthsummit.com')?.short, 'DFWS')
  assert.equal(profileForUrl(W)?.seriesHome, true)
  for (const u of ['https://dubaifintechsummit.com/other-event/', `${W}/philippines/`, `${W}/philippines2027/`, `${W}/mumbai/`, `${W}/dubai/`, 'nonsense', '', null]) assert.equal(profileForUrl(u), null)
})
test('campaign links stay inside the edition', () => {
  const link = (base: string, site: string) => { const r = buildUtm({ base, source: 'linkedin', medium: 'social', campaign: 'x' }, site); return 'url' in r ? r.url.split('?')[0] : r.error }
  assert.equal(link('/', `${W}/philippines/`), `${W}/philippines/`)
  assert.equal(link('/speakers/', `${W}/philippines`), `${W}/philippines/speakers/`)
  assert.equal(link('/philippines/speakers/', `${W}/philippines/`), `${W}/philippines/speakers/`)
  assert.equal(link(`${W}/`, `${W}/philippines/`), `${W}/`)
  assert.equal(link('/speakers/', 'https://dubaifintechsummit.com'), 'https://dubaifintechsummit.com/speakers/')
})
test('no address, no scope', () => { assert.equal(scopeOf(null), null); assert.equal(scopeOf('mailto:a@b.c'), null) })
test('the page of a series does not take an unregistered edition for its own', () => {
  const s = scopeOf('https://worldaishow.com', ['https://worldaishow.com/philippines/'])!
  for (const p of ['/', '/blogs/', '/blogs/a']) assert.ok(ownPage(s, p))
  for (const p of ['/malaysia/', '/mumbai/enterprise/', '/philippines/']) assert.ok(!ownPage(s, p))
  assert.ok(ownPage(scopeOf('https://dubaifintechsummit.com')!, '/speakers/')); assert.ok(ownPage(scopeOf('https://worldaishow.com/philippines/')!, '/philippines/speakers/'))
})
