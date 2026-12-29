import { test } from 'node:test'
import assert from 'node:assert/strict'
process.env.NEXT_PUBLIC_SUPABASE_URL ||= 'http://localhost:1'; process.env.SUPABASE_SERVICE_ROLE_KEY ||= 'x'; process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ||= 'x'
import { EMPTY, INDUSTRY_ID, type Filters } from './filters'
import type { Hit } from './find'

/* A small world that both stand-ins search. */
type P = { id: string; title: string; country: string; domain: string; tag: string; kw: string }
const W: P[] = Array.from({ length: 620 }, (_, i) => ({ id: String(i), title: i % 2 ? 'CIO' : 'CEO', country: i % 5 ? 'Oman' : 'Bahrain', domain: `c${i % 134}.com`, tag: i % 3 ? 'Banking' : 'Retail', kw: i % 4 ? '' : 'neobank' }))
const apollo = async (_p: string, b: Record<string, unknown>) => {
  const has = (k: string, v: string) => !b[k] || (b[k] as string[]).includes(v)
  assert.ok(!b.q_organization_domains_list || (b.q_organization_domains_list as string[]).length <= 1000)
  const hit = W.filter(p => has('person_titles', p.title) && has('person_locations', p.country) && has('q_organization_domains_list', p.domain) && has('organization_industry_tag_ids', INDUSTRY_ID[p.tag]) && has('q_organization_keyword_tags', p.kw)), n = b.per_page as number, at = ((b.page as number) - 1) * n
  return { total_entries: hit.length, people: hit.slice(at, at + n).map(p => ({ id: p.id, first_name: 'A', title: p.title, organization: { name: p.domain } })) }
}
const hubspot = async (_m: string, _p: string, b: any) => { // eslint-disable-line @typescript-eslint/no-explicit-any
  assert.ok(b.filterGroups.length <= 5); assert.ok(b.filterGroups.reduce((a: number, g: any) => a + g.filters.length, 0) <= 18) // eslint-disable-line @typescript-eslint/no-explicit-any
  assert.ok(b.filterGroups.every((g: any) => g.filters.length <= 6)) // eslint-disable-line @typescript-eslint/no-explicit-any
  const val = (p: P, k: string) => (({ jobtitle: p.title, country: p.country, hs_email_domain: p.domain, hs_email_optout: p.id === '7' ? 'true' : '' }) as Record<string, string>)[k]
  const hit = W.filter(p => b.filterGroups.some((g: any) => g.filters.every((f: any) => { assert.ok(!f.values || f.values.length <= 100); return ['GT', 'HAS_PROPERTY'].includes(f.operator) ? false : f.operator === 'NOT_HAS_PROPERTY' ? true : f.operator === 'NEQ' ? val(p, f.propertyName) !== f.value : f.operator === 'IN' ? f.values.includes(val(p, f.propertyName)) : val(p, f.propertyName) === f.value }))), at = Number(b.after ?? 0) // eslint-disable-line @typescript-eslint/no-explicit-any
  return { status: 200, body: { total: hit.length, results: hit.slice(at, at + b.limit).map(p => ({ id: p.id, properties: { firstname: 'A', lastname: 'B', email: `p${p.id}@${p.domain}`, jobtitle: p.title, country: p.country, hs_email_optout: p.id === '7' ? 'true' : null } })), paging: at + b.limit < hit.length ? { next: { after: String(at + b.limit) } } : undefined } }
}
const all = async (e: { page(f: Filters, t: (h: Hit[]) => boolean): Promise<boolean> }, f: Filters) => { const ids = new Set<string>(); await e.page(f, h => { h.forEach(x => ids.add(x.id)); return true }); return ids }
const list134 = Array.from({ length: 134 }, (_, i) => `c${i}.com`)

test('the number shown is the number that would be added, whatever the filters', async () => {
  const { apolloEngine, hubspotEngine } = await import('./find')
  const cases: [Filters, string[], string[]][] = [
    [{ ...EMPTY, titles: ['CIO'] }, [], []], [{ ...EMPTY, titles: ['CIO'], countries: ['Bahrain'] }, [], ['c1.com', 'c5.com']], [{ ...EMPTY, titles: ['CIO'], listOnly: true }, list134.slice(0, 20), []],
    [{ ...EMPTY, countries: ['Oman'], listOnly: true }, list134, ['c1.com']], [{ ...EMPTY, countries: ['Oman'], listOnly: true }, [], []],
  ]
  for (const [f, at, not] of cases) for (const e of [apolloEngine({ at, not }, apollo as never), hubspotEngine({ at, not }, x => x, hubspot as never)]) {
    const n = await e.count(f), got = await all(e, f), right = W.filter(p => (!f.titles.length || f.titles.includes(p.title)) && (!f.countries.length || f.countries.includes(p.country)) && (!f.listOnly || at.includes(p.domain)) && !not.includes(p.domain))
    assert.equal(n, got.size, JSON.stringify([f, at.length, not]))
    assert.ok(right.every(p => got.has(p.id) || p.id === '7')); assert.ok([...got].every(id => right.some(p => p.id === id)))
  }
})
test('an industry or a keyword: people in either, each once', async () => {
  const { apolloEngine } = await import('./find'), e = apolloEngine({ at: [], not: [] }, apollo as never), f = { ...EMPTY, industries: ['Banking'], keywords: ['neobank'] }
  const right = W.filter(p => p.tag === 'Banking' || p.kw === 'neobank').length
  assert.equal(await e.count(f), right); assert.equal((await all(e, f)).size, right)
})
test('someone who unsubscribed in HubSpot is not offered', async () => {
  const { hubspotEngine } = await import('./find')
  assert.ok(!(await all(hubspotEngine({ at: [], not: [] }, x => x, hubspot as never), { ...EMPTY, titles: ['CIO'] })).has('7'))
})
test('many titles stay inside HubSpot\'s limits', async () => {
  const { hubspotEngine } = await import('./find'), e = hubspotEngine({ at: list134, not: [] }, x => x, hubspot as never)
  assert.equal(await e.count({ ...EMPTY, titles: ['CIO', 'CEO', ...Array.from({ length: 20 }, (_, i) => `T${i}`)], countries: ['Oman'], seniorities: [], listOnly: true }), W.filter(p => p.country === 'Oman' && p.id !== '7').length)
})
test('a brief becomes only filters that exist, and says how each sector was read', async () => {
  const { draftFilters } = await import('./brief')
  const r = await draftFilters({ has: [], l1: [], l2: [], titles: ['CIO'], seniorities: [], countries: [], sizes: [], description: 'x' }, '', [{ l1: 'B', l2: 'Banks' }], async () => ({ titles: ['cio', 'Chief Information Officer'], seniorities: [], countries: ['Oman'], sizes: ['gigantic'], sectors: [{ asked: 'banks', industries: ['banking'], keywords: [], categories: ['Banks', 'Nope'] }, { asked: 'digital banks', industries: ['Neobanking'], keywords: ['neobank', 'digital bank'], categories: [] }] }) as never)
  assert.deepEqual(r.filters, { ...EMPTY, titles: ['CIO', 'Chief Information Officer'], countries: ['Oman'], industries: ['Banking'], keywords: ['neobank', 'digital bank'], l2: ['Banks'] })
  assert.deepEqual(r.notes, ['"banks": Apollo\'s own industry Banking is used.', '"digital banks": Apollo has no such industry, so the keywords neobank, digital bank are used.'])
})
test('a half-hidden last name', async () => {
  const { fitsMask } = await import('./find')
  assert.ok(fitsMask('Karimi', 'Ka***i')); assert.ok(!fitsMask('Khan', 'Ka***i')); assert.ok(!fitsMask('', 'Ka***i')); assert.ok(!fitsMask('Karimi', undefined)); assert.ok(!fitsMask('Karimi', 'Karimi')); assert.ok(!fitsMask('Kai', 'Kai***i'))
})

test('someone who fits two titles, or is past the end of what HubSpot shows, is handled', async () => {
  const all = Array.from({ length: 60 }, (_, i) => i), ask = async (_m: string, _p: string, b: any) => { const at = Number(b.after ?? 0); return { status: 200, body: { total: 60, results: all.slice(0, 1).map(() => ({ id: String(at), properties: { firstname: 'A', lastname: 'B', email: `p${at}@x.com`, jobtitle: 'Director' } })), paging: { next: { after: String(at + 2000) } } } } } // eslint-disable-line @typescript-eslint/no-explicit-any
  const { hubspotEngine } = await import('./find')
  let n = 0; const more = await hubspotEngine({ at: [], not: [] }, x => x, ask as never).page({ ...EMPTY, titles: ['Director', 'Marketing Director'] }, h => { n += h.length; return true })
  assert.equal(more, true); assert.equal(n, 5)
})
