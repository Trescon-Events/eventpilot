import test from 'node:test'
import assert from 'node:assert/strict'
import { profileForUrl } from './profiles-list'

process.env.NEXT_PUBLIC_SUPABASE_URL ??= 'http://localhost:1'; process.env.SUPABASE_SERVICE_ROLE_KEY ??= 'test'; process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ??= 'test'
const W = 'https://worldaishow.com'
const hs = (n: number, total = 10) => ({ total, newContacts: n, formSubmitters: n, knownVisitors: null, byIndustry: [{ name: 'Banking <b>', count: n }], byCountry: [], bySeniority: [] })
const ga = (n: number) => ({ host: 'x', sessions: n, users: n, newUsers: n, leads: 1, sources: [], pages: [{ name: '/philippines/', count: n }], countries: [] })

test('an edition counts its brand and country together; a single event and the series count by brand', async () => {
  const { groupsFor } = await import('./daily-summary')
  const ph = groupsFor(profileForUrl(`${W}/philippines/`)!)
  assert.deepEqual(ph.map(g => g.filters.map(f => `${f.propertyName}=${f.value}`)), [['form_event_brand=World AI Show', 'form_event_country=Philippines']])
  assert.deepEqual(groupsFor(profileForUrl(W)!).map(g => g.filters.map(f => f.propertyName)), [['form_event_brand'], ['events_consented']])
  assert.equal(groupsFor(profileForUrl('https://dubaifintechsummit.com')!).length, 3)
})
test('the series email: one line and one section per website, gaps shown as gaps, nothing from HubSpot treated as HTML', async () => {
  const [{ renderSeries }, { defaultSummary }] = await Promise.all([import('./series-summary'), import('./daily-summary')])
  const d = { name: 'World AI Show', problems: ['World AI Show Malaysia, Google Analytics: down'], all: { hubspot: hs(3, 72), ga4: ga(25) },
    parts: [{ site: profileForUrl(`${W}/philippines/`)!, tracked: true, hubspot: hs(1), ga4: ga(0) }, { site: profileForUrl(`${W}/malaysia/`)!, tracked: false, hubspot: hs(2), ga4: null }, { site: profileForUrl(W)!, tracked: true, hubspot: null, ga4: ga(25) }] }
  const { subject, html } = renderSeries(d, defaultSummary('World AI Show'), 'today')
  assert.equal(subject, 'World AI Show daily summary: 3 new contacts')
  for (const t of ['World AI Show Philippines', 'World AI Show Malaysia', 'Series page and blog', 'Whole series', 'No website visits were recorded yesterday.', 'not measured yet', 'Google Analytics: down', 'Banking &lt;b&gt;']) assert.ok(html.includes(t), t)
  assert.ok(!html.includes('Banking <b>')); assert.ok(html.includes('–')); assert.equal(html.match(/<h2/g)!.length, 3)
  const none = renderSeries(d, { ...defaultSummary('x'), figures: Object.fromEntries(Object.keys(defaultSummary('x').figures).map(k => [k, false])) as never }, 'today')
  assert.ok(!none.html.includes('Whole series</b>'))
})
