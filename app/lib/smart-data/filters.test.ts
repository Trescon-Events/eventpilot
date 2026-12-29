import { test } from 'node:test'
import assert from 'node:assert/strict'
import { active, cleanFilters, effects, EMPTY, INDUSTRY_ID, sentence, why, without, type Filters } from './filters'

const F: Filters = { ...EMPTY, titles: ['CIO', 'Head of Digital'], countries: ['Bahrain'], sizes: ['51-200'], industries: ['Banking'], l2: ['Banks'] }

test('only values that can be searched for survive', () => {
  const f = cleanFilters({ titles: [' CIO ', 'CIO', 5], seniorities: ['vp', 'Emperor'], sizes: ['51-200', 'huge'], industries: ['banking', 'Neobanks'], l2: ['banks', 'Nope'], listOnly: 'yes' }, ['Banks'])
  assert.deepEqual(f, { ...EMPTY, titles: ['CIO', '5'], seniorities: ['VP'], sizes: ['51-200'], industries: ['Banking'], l2: ['Banks'] })
  assert.deepEqual(cleanFilters(null, []), EMPTY)
})
test('industry ids are Apollo ids, each used once', () => {
  const ids = Object.values(INDUSTRY_ID)
  assert.equal(ids.length, 148); assert.equal(new Set(ids).size, 148); assert.ok(ids.every(i => /^[0-9a-f]{24}$/.test(i)))
  assert.equal(INDUSTRY_ID.Banking, '5567ce237369644ee5490000')
})
test('the sentence names exactly the filters that take part', () => {
  assert.equal(sentence(F, 'apollo', 0), 'People with a title like CIO or Head of Digital, based in Bahrain, at companies with 51-200 employees, in Banking. Searched in Apollo.')
  assert.equal(sentence({ ...F, listOnly: true }, 'hubspot', 134), 'People with a title like CIO or Head of Digital, based in Bahrain, at the 134 companies listed, in Banks. Searched in HubSpot.')   // no size in HubSpot
  assert.equal(sentence(without(F, 'titles', 'sizes'), 'apollo', 0), 'People, based in Bahrain, in Banking. Searched in Apollo.')
  for (const at of ['apollo', 'hubspot'] as const) for (const k of active(F, at)) assert.notEqual(sentence(without(F, k), at, 0), sentence(F, at, 0))
})
test('an empty result names the filter responsible', async () => {
  const count = async (f: Filters) => f.sizes.length ? 0 : 40
  const r = await effects(F, 'apollo', 0, count)
  assert.deepEqual(r.fixes, [{ keys: ['sizes'], label: 'Company size', total: 40 }])
  assert.equal(r.filters.length, 4)
})
test('when no single filter is responsible, a pair is named', async () => {
  const r = await effects(F, 'apollo', 0, async f => f.sizes.length || f.titles.length ? 0 : 7)
  assert.deepEqual(r.fixes, [{ keys: ['titles', 'sizes'], label: 'Job titles and Company size', total: 7 }])
})
test('a search with one filter is never compared with everyone', async () => {
  let asked = 0
  assert.deepEqual(await effects({ ...EMPTY, countries: ['Mars'] }, 'apollo', 0, async () => { asked++; return 1e9 }), { filters: [], fixes: [] })
  assert.equal(asked, 0)
})
test('reasons say only what is known', () => {
  assert.deepEqual(why(F, 'apollo', { title: 'Group CIO' }), ['Title contains "CIO"', 'Country, company size, industry: matched by Apollo'])
  assert.deepEqual(why(F, 'hubspot', { title: 'IT Director', country: 'Bahrain' }), ['Title is similar to one you asked for', 'Based in Bahrain', 'Industry: matched by HubSpot'])
})
