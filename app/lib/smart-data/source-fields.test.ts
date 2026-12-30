import test from 'node:test'
import assert from 'node:assert/strict'
import { departmentLabel, effectiveSources, extraOf, goesTo, INCOMING, repaired, shapeOf, SMART_FIELDS, sourceProblem, spread } from './source-fields'
import { compare, type SeenRow } from './provider-shape'
import { liveProviders } from './providers'
import { changesFor, chosenProperty, COMPANY_FIELDS, CONTACT_FIELDS, isOn, optionFor, propertyFor, type PropertyDef } from './hubspot-fields'

const APOLLO = { id: 'a', first_name: 'Ana', last_name: 'Lim', title: 'Head of Data', seniority: 'head', departments: ['c_suite', 'master_information_technology'], headline: 'Data person', country: 'Indonesia', city: 'Jakarta', state: 'Jakarta', email: 'ana@bank.co.id', organization: { name: 'Bank', primary_domain: 'bank.co.id', industry: 'banking', estimated_num_employees: 850, country: 'Indonesia', keywords: ['loans', 'cards'], founded_year: 1990 } }

test('by default only the agreed details are kept, and each goes to its own Smart Data field', () => {
  const s = spread(APOLLO, 'apollo', {})
  assert.deepEqual(s, { person: { jobTitle: 'Head of Data', seniority: 'head', department: 'c_suite, master_information_technology', country: 'Indonesia', city: 'Jakarta' }, company: { industry: 'banking', size: '850', companyCountry: 'Indonesia' } })
  const to = INCOMING.map(i => i.to).filter(Boolean); assert.equal(new Set(to).size, to.length); assert.ok(to.every(t => SMART_FIELDS.some(f => f.key === t)))
})
test('a detail can be pointed at another Smart Data field, or not kept', () => {
  const s = spread(APOLLO, 'apollo', { title: null, headline: 'jobTitle', companyKeywords: 'keywords' })
  assert.equal(s.person.jobTitle, 'Data person'); assert.equal(s.company.keywords, 'loans, cards'); assert.deepEqual(extraOf({ department: 'x', jobTitle: 'y' }), { departments: 'x' })
})
test('wrong choices are refused', () => {
  assert.match(sourceProblem('headline', 'jobTitle', {})!, /already filled from "Title"/); assert.equal(sourceProblem('headline', 'jobTitle', { title: null }), null)
  assert.match(sourceProblem('email', 'city', {})!, /recognise/); assert.match(sourceProblem('title', 'industry', {})!, /Choose one/); assert.match(sourceProblem('nothing', null, {})!, /Unknown/); assert.equal(sourceProblem('title', null, {}), null)
  assert.equal(goesTo(INCOMING.find(i => i.key === 'title')!, { title: 'industry' }), null)   // a wrong value in the settings is not used
  assert.equal(effectiveSources({ title: null })['source.title'], null); assert.ok(!('source.email' in effectiveSources({})))
})
test('the lookup itself follows the mapping, for Apollo and for Lusha', async () => {
  const answer = (body: unknown) => (async () => new Response(JSON.stringify(body))) as unknown as typeof fetch
  const a = (await liveProviders({ APOLLO_API_KEY: 'x' }, answer({ person: APOLLO }), { sources: async () => ({ city: null, state: 'city' }) }).apolloMatch({})).value!
  assert.equal(a.firstName, 'Ana'); assert.equal(a.city, 'Jakarta'); assert.deepEqual(a.kept, { department: 'c_suite, master_information_technology' }); assert.equal(a.company!.size, '850'); assert.equal(a.company!.country, 'Indonesia'); assert.equal(a.company!.kept, undefined)
  const l = (await liveProviders({ LUSHA_API_KEY: 'x' }, answer({ results: [{ firstName: 'Ana', lastName: 'Lim', jobTitle: { title: 'CIO', seniority: 'Vice President', departments: ['Information Technology'] }, location: { country: 'Indonesia' }, emails: [{ email: 'ana@bank.co.id', type: 'work' }], company: { name: 'Bank', domain: 'bank.co.id', industry: { id: 4 } } }] })).lushaEmail({})).value!
  assert.equal(l.jobTitle, 'CIO'); assert.equal(l.seniority, 'Vice President'); assert.deepEqual(l.kept, { department: 'Information Technology' }); assert.equal(l.company!.industry, undefined)
})
test('departments are written as people read them', () => {
  assert.equal(departmentLabel('c_suite, master_information_technology, master_marketing'), 'C-Suite, Information Technology, Marketing'); assert.equal(departmentLabel('General Management'), 'General Management'); assert.equal(departmentLabel('IT, PR & Comms'), 'IT, PR & Comms'); assert.equal(departmentLabel(''), null); assert.equal(departmentLabel(undefined), null)
})
const contact = (k: string) => CONTACT_FIELDS.find(f => f.key === k)!, company = (k: string) => COMPANY_FIELDS.find(f => f.key === k)!
test('the switch turns a field off and on again, without losing which field it was; some are always sent', () => {
  assert.equal(propertyFor('contact', contact('city'), { 'on.contact.city': 'no' }), null); assert.equal(chosenProperty('contact', contact('city'), { 'on.contact.city': 'no' }), 'city')
  assert.equal(propertyFor('contact', contact('firstName'), { 'on.contact.firstName': 'no' }), 'firstname'); assert.equal(propertyFor('contact', contact('state'), {}), null); assert.equal(propertyFor('contact', contact('state'), { 'on.contact.state': 'yes' }), 'state')
  assert.deepEqual([...CONTACT_FIELDS, ...COMPANY_FIELDS].filter(f => f.always).map(f => f.key), ['firstName', 'lastName', 'target_delegate', 'target_bespoke_delegate', 'target_vendor', 'target_speaker', 'target_media', 'target_partner', 'target_investor', 'target_startup', 'tags', 'emailCheckedOn', 'enrichedOn', 'doNotCall', 'name', 'domain'])
  assert.equal(isOn('company', company('size'), {}), true); assert.equal(propertyFor('company', company('size'), {}), 'numberofemployees')
})
const drop = (...values: string[]): PropertyDef => ({ type: 'enumeration', fieldType: 'select', options: values.map(v => ({ label: v, value: v })) })
test('"&" and "and" are the same word; Head goes to Director; a person\'s choice comes first', () => {
  const i = drop('INFORMATION TECHNOLOGY AND SERVICES', 'OIL ENERGY')
  assert.equal(optionFor(i, 'information technology & services'), 'INFORMATION TECHNOLOGY AND SERVICES'); assert.equal(optionFor(i, 'Oil, Gas & Mining'), null)
  assert.equal(optionFor({ ...i, chosen: { oilgasandmining: 'OIL ENERGY' } }, 'Oil, Gas & Mining'), 'OIL ENERGY'); assert.equal(optionFor({ ...i, chosen: { oilgasandmining: 'GONE' } }, 'Oil, Gas & Mining'), null)
  const s: PropertyDef = { type: 'enumeration', fieldType: 'select', options: [{ label: 'VP', value: 'vp' }, { label: 'Director', value: 'director' }, { label: 'Executive', value: 'executive' }] }
  assert.equal(optionFor(s, 'head'), 'director'); assert.equal(optionFor(s, 'vice_president'), 'vp'); assert.equal(optionFor(s, 'Vice President'), 'vp'); assert.equal(optionFor(s, 'c_suite'), 'executive'); assert.equal(optionFor({ ...s, chosen: { head: 'executive' } }, 'head'), 'executive'); assert.equal(optionFor({ ...s, chosen: { head: '' } }, 'head'), null)
})
test('a number field only gets a number, and only when HubSpot has none', () => {
  const defs = { numberofemployees: { type: 'number', fieldType: 'number', options: [] } }
  assert.deepEqual(changesFor('company', { size: '850' }, null, null, {}, defs), { numberofemployees: { old: null, new: '850' } }); assert.deepEqual(changesFor('company', { size: '51-200' }, null, null, {}, defs), {})
  assert.deepEqual(changesFor('company', { size: '850' }, null, { id: '1', properties: { numberofemployees: '900' } }, {}, defs), {})
})

test('a Smart Data field someone made works like the others, and is sent only once a HubSpot field is chosen', () => {
  const s = { 'own.person.my_team_role': 'Team role', functions: 'my_team_role' }
  assert.equal(goesTo(INCOMING.find(i => i.key === 'functions')!, s), 'my_team_role'); assert.equal(goesTo(INCOMING.find(i => i.key === 'functions')!, { functions: 'my_team_role' }), null)
  assert.equal(goesTo(INCOMING.find(i => i.key === 'companyPhone')!, { ...s, companyPhone: 'my_team_role' }), null)   // made for people, not for companies
  assert.deepEqual(spread({ functions: ['ops', 'it'] }, 'apollo', s).person, { my_team_role: 'ops, it' }); assert.deepEqual(extraOf({ my_team_role: 'ops' }), { my_team_role: 'ops' })
  const m = { 'own.contact.my_team_role': 'Team role' }, defs = { team: { type: 'string', fieldType: 'text', options: [] } }
  assert.deepEqual(changesFor('contact', { my_team_role: 'ops' }, null, null, m, defs), {}); assert.deepEqual(changesFor('contact', { my_team_role: 'ops' }, null, null, { ...m, 'contact.my_team_role': 'team', 'on.contact.my_team_role': 'yes' }, defs), { team: { old: null, new: 'ops' } })
})
test('after a provider renames a field, it is read from the new place, also when we read it by name', async () => {
  const { email, title, ...rest } = APOLLO, answer = { ...rest, work_email: email, job_title: title }
  assert.equal(spread(answer, 'apollo', { 'path.apollo.title': 'job_title' }).person.jobTitle, 'Head of Data')
  assert.equal(repaired(answer, 'apollo', { 'path.apollo.email': 'work_email' }).email, 'ana@bank.co.id'); assert.equal(repaired(answer, 'apollo', {}), answer)
  assert.equal(repaired({ organization: { title: 'Bank' } }, 'apollo', { 'path.apollo.companyName': 'organization.title' }).organization.name, 'Bank')
})
test('the shape of an answer holds field names only', () => {
  const s = shapeOf(APOLLO); assert.ok(s.keys.includes('organization.industry') && s.keys.includes('title')); assert.ok(!JSON.stringify(s).includes('Ana') && !JSON.stringify(s).includes('@'))
  assert.deepEqual(shapeOf({ a: null, b: '', c: [], d: 0, organization: null }), { keys: ['a', 'b', 'c', 'd', 'organization'], filled: ['d'] })
})
const seen = (provider: string, path: string, before: number, now: number, x: Partial<SeenRow> = {}): SeenRow => ({ provider, path, keys_before: before, filled_before: before, keys_now: now, filled_now: now, first_seen: '2027-01-01', ...x })
test('the weekly check notices a field that was renamed, emptied or added, and stays quiet otherwise', () => {
  const usual = INCOMING.filter(i => i.apollo).map(i => seen('apollo', i.apollo![1], 100, 30)), ok = [seen('apollo', '', 100, 30), ...usual], known = { apollo: '2027-01-02' }
  const without = (path: string, r?: SeenRow) => [...ok.filter(x => x.path !== path), ...(r ? [r] : [])], short = (rows: SeenRow[], s = {}) => compare(rows, s, known).map(f => `${f.kind} ${f.path}`)
  assert.deepEqual(short(ok), [])
  assert.deepEqual(short([...without('title', seen('apollo', 'title', 100, 0)), seen('apollo', 'job_title', 0, 30, { first_seen: '2027-01-09' })]), ['gone title', 'new job_title'])
  assert.deepEqual(short([...without('title', seen('apollo', 'title', 100, 0)), seen('apollo', 'job_title', 0, 30, { first_seen: '2027-01-09' })], { 'path.apollo.title': 'job_title' }), [])
  assert.deepEqual(short(without('city', seen('apollo', 'city', 100, 30, { filled_now: 0 }))), ['empty city'])
  assert.deepEqual(short(without('headline', seen('apollo', 'headline', 100, 30, { filled_before: 2, filled_now: 0 }))), [])   // rarely filled, so silence says nothing
  assert.deepEqual(short([seen('apollo', '', 100, 3), ...usual.map(r => ({ ...r, keys_now: 0, filled_now: 0 }))]), [])   // too few answers
  assert.deepEqual(short(without('seniority')), ['never seniority']); assert.deepEqual(compare([...ok, seen('apollo', 'x', 0, 9, { first_seen: '2027-01-09' })], {}, {}), [])   // before the first check nothing is new
  assert.deepEqual(short([...ok, seen('apollo', 'x', 0, 9, { first_seen: '2027-01-09' })], { 'ignore.apollo.x': 'yes' }), [])
})
