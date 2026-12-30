import test from 'node:test'
import assert from 'node:assert/strict'
import { SERIES } from './profiles-list'
import { checkDetails, cleanFolder, editionProfile, EVENT_COUNTRIES, foldersIn, suggestFor } from './site-details'

const S = SERIES[0], W = 'https://worldaishow.com'
const d = (o: object = {}) => ({ series: 'worldaishow.com', live_url: `${W}/vietnam/`, place: 'Vietnam', country: 'Vietnam', ...o })

test('a folder is accepted however it is written, and only a folder of a current edition', () => {
  for (const x of ['vietnam', '/Vietnam/', 'worldaishow.com/vietnam', `${W}/vietnam/`, 'www.worldaishow.com/vietnam/']) assert.equal(cleanFolder(S, x), '/vietnam/')
  assert.equal(cleanFolder(S, 'mumbai/enterprise'), '/mumbai/enterprise/')
  for (const x of ['', '/', W, 'blogs/x', 'malaysia2026', 'a/b/c', '../x', 'https://evil.com/vietnam/', 'vietnam?x=1', '//evil.com', null, 7]) assert.equal(cleanFolder(S, x), null, String(x))
})
test('details are checked, cleaned and never accept another domain', () => {
  const ok = checkDetails(d({ place: '  Viet   Nam ' })); assert.ok(ok.ok && ok.value.place === 'Viet Nam')
  for (const x of [d({ series: 'other.com' }), d({ live_url: 'https://evil.com/vietnam/' }), d({ live_url: W }), d({ place: '<b>x</b>' }), d({ place: 'V' }), d({ country: 'Atlantis' }), d({ country: 'United Arab Emirates' }), null]) assert.equal(checkDetails(x).ok, false)
  assert.ok(EVENT_COUNTRIES.includes('UAE'))
})
test('an edition set up by the team gets its settings only at the approved address, and no right to write to a repository', () => {
  const p = editionProfile(d(), `${W}/vietnam`)!
  assert.deepEqual([p.brand, p.country, p.name, p.short, p.series, p.repo, p.seriesHome], ['World AI Show', 'Vietnam', 'World AI Show Vietnam', 'WAIS Vietnam', 'World AI Show', null, undefined])
  assert.equal(editionProfile(d(), `${W}/malaysia/`), null); assert.equal(editionProfile(undefined, `${W}/vietnam/`), null); assert.equal(editionProfile(d(), null), null)
})
test('suggestions from the event name', () => {
  const s = (n: string) => Object.values(suggestFor(S, n)).join('|')
  assert.equal(s('World AI Show Philippines 2027'), 'Philippines|Philippines'); assert.equal(s('World AI Show Enterprise India 2027'), 'Enterprise India|India')
  assert.equal(s('World AI Show BFSI Dubai 2027'), 'BFSI Dubai|UAE'); assert.equal(s('World AI Show Somewhere 2027'), 'Somewhere|')
})
test('edition folders are found on the series page; archives, blog and files are not', () => {
  const html = `<a href="${W}/philippines/">a</a><a href="/malaysia/">b</a><a href="${W}/malaysia2026">c</a><a href="/blogs/">d</a><link href="/assets/css/style.css"><a href="https://other.com/x/">e</a><a href="/">f</a>`
  assert.deepEqual(foldersIn(S, html), ['/malaysia/', '/philippines/'])
})
