import { test } from 'node:test'
import assert from 'node:assert/strict'
import { brandOf, groupName, sistersOf, type Org } from './sisters'

const org = (name: string, domain: string | null, country: string | null = 'Philippines', size: number | null = 100): Org => ({ id: name, name, domain, country, size })
const base = { name: 'Zorvex Land, Inc.', domain: 'zorvexland.example', country: null }

test('companies of the same group are found by whole words of the name', () => {
  assert.equal(groupName('Zorvex Group'), 'zorvex'); assert.equal(groupName('The Holding Company'), 'holding')
  const r = sistersOf(base, [org('Zorvex Land, Inc.', 'zorvexland.example'), org('Zorvex Land Premier', 'premier.example'), org('Zorvex Landmark', 'landmark.example'), org('Zorvex Land Group', 'group.example'), org('My Zorvex Land', 'my.example')])
  assert.deepEqual(r.list.map(x => x.domain), ['premier.example', 'group.example']); assert.ok(r.list.every(x => x.keep))
})
test('a longer name on the list is cut to the brand its website shows', () => {
  assert.equal(brandOf({ name: 'Zorvex NBD Bank PJSC', domain: 'zorvex-nbd.example' }), 'zorvex nbd'); assert.equal(brandOf({ name: 'Zorvex NBD Bank', domain: 'znb.example' }), 'zorvex nbd bank'); assert.equal(brandOf({ name: 'Zorvex Group', domain: null }), 'zorvex')
  assert.deepEqual(sistersOf({ name: 'Zorvex NBD Bank PJSC', domain: 'zorvexnbd.example', country: null }, [org('Zorvex NBD Securities', 'zs.example')]).list.map(x => x.keep), [true])
})
test('the company itself, its own website and repeats are not offered', () => {
  const r = sistersOf(base, [org('Zorvex Land Hotels', 'zorvexland.example'), org('Zorvex Land Premier', 'premier.example'), org('Zorvex Land Premier Sales', 'premier.example'), org('Zorvex Land', null)])
  assert.deepEqual(r, { list: [r.list[0]], noSite: [], tiny: 0 }); assert.equal(r.list[0].domain, 'premier.example')
})
test('one-person listings are dropped, and an unknown size is kept', () => {
  const r = sistersOf(base, [org('Zorvex Land by A Person', 'agent.example', 'Philippines', 1), org('Zorvex Land Agent', null, null, 0), org('Zorvex Land Estates', 'estates.example', null, null)])
  assert.equal(r.tiny, 2); assert.deepEqual(r.list.map(x => [x.domain, x.keep]), [['estates.example', true]]); assert.deepEqual(r.noSite, [])
})
test('another country, or a short name many companies share, is shown but not ticked', () => {
  const abroad = sistersOf(base, [org('Zorvex Land, Inc.', 'zorvexland.example'), org('Zorvex Land Egypt', 'eg.example', 'Egypt')])
  assert.equal(abroad.list[0].keep, false); assert.match(abroad.list[0].info, /same country/)
  assert.equal(sistersOf({ ...base, country: 'egypt' }, [org('Zorvex Land Egypt', 'eg.example', 'Egypt')]).list[0].keep, true)   // Apollo does not know the base: its country on the request counts
  const short = sistersOf({ name: 'ZVX Group', domain: 'zvx.example', country: null }, [org('ZVX Marketing', 'zm.example')])
  assert.equal(short.list[0].keep, false); assert.match(short.list[0].info, /many companies/)
})
test('general words are not proof: Emirates Group does not own Emirates Steel', () => {
  for (const name of ['Emirates Group', 'National Holding', 'Global Group']) { const w = name.split(' ')[0], r = sistersOf({ name, domain: 'g.example', country: null }, [org(`${w} Paints`, 'paints.example')]); assert.deepEqual(r.list.map(x => x.keep), [false], name) }
  assert.equal(sistersOf({ name: 'Emirates NBD', domain: 'g.example', country: null }, [org('Emirates NBD Securities', 's.example')]).list[0].keep, true)
})
test('a sister without a website is named, because it cannot be searched', () => {
  assert.deepEqual(sistersOf(base, [org('Zorvex Land News', null), org('Zorvex Land News', null)]).noSite, ['Zorvex Land News'])
  assert.deepEqual(sistersOf({ name: '', domain: null, country: null }, [org('Anything', 'a.example')]).list, [])
})
