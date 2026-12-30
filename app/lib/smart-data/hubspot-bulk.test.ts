import test from 'node:test'
import assert from 'node:assert/strict'
import { lastBounced, makeHubSpot, readDefs, type Outgoing } from './hubspot-bulk'
import { changesFor, NEVER, type Changes } from './hubspot-fields'
import { fakeHubSpot } from './testing/fake-hubspot.mjs'

const MAP = { 'contact.tags': 'smart_data_tags', 'contact.emailStatus': 'email_check_result' }
const person = (n: string, over: Partial<Outgoing> = {}, values: Outgoing['values'] = {}): Outgoing => ({
  id: n, email: `${n}@bank.example`, linkedinUrl: `https://www.linkedin.com/in/${n}`, list: 'ready', checkedAt: new Date().toISOString(), keepHubspotEmail: false,
  values: { firstName: n, lastName: 'Rao', jobTitle: 'Director', company: 'Bank', website: 'bank.example', country: 'India', linkedin: `https://www.linkedin.com/in/${n}`, l1: 'Banking', l2: ['Banks'], source: 'DRT Bulk Upload', tags: ['Event A', 'Delegate'], emailStatus: 'Good', seniority: 'c_suite', ...values },
  company: { domain: 'bank.example', checkedAt: null, values: { name: 'Bank', country: 'India', l1: 'Banking', l2: ['Banks'] } }, ...over,
})
async function setup() {
  const hs = fakeHubSpot(), log: { object: string; hubspotId: string; action: string; changes: Changes }[] = []
  const store = { log: async (e: typeof log) => { log.push(...e); return async () => { for (const x of e) log.splice(log.indexOf(x), 1) } } }
  const api = makeHubSpot(hs.call as never, MAP, await readDefs(hs.call as never, MAP))
  const lists = { ready: await api.makeList('E | R | Ready', 7), risky: await api.makeList('E | R | Risky - do not bulk send', 7) }
  return { hs, log, api, lists, store, send: (p: Outgoing[]) => api.send(p, lists, store as never), contacts: () => Object.values(hs.state.contacts) as { id: string; properties: Record<string, string | null> }[] }
}

test('new people are created, linked to one company and put in the right list; sending again makes no duplicates', async () => {
  const t = await setup(), people = [person('asha'), person('ravi', { list: 'risky' })]
  assert.deepEqual((await t.send(people)).map(r => r.action), ['create', 'create'])
  assert.deepEqual((await t.send(people)).map(r => r.action), ['same', 'same'])
  assert.equal(t.contacts().length, 2); assert.equal(Object.keys(t.hs.state.companies).length, 1); assert.equal((t.hs.state as never as { links: [] }).links.length, 2)
  const by = (n: string) => t.contacts().find(c => c.properties.firstname === n)!
  assert.deepEqual((t.hs.state.lists as never as Record<string, { ids: string[] }>)[t.lists.ready].ids, [by('asha').id]); assert.deepEqual((t.hs.state.lists as never as Record<string, { ids: string[] }>)[t.lists.risky].ids, [by('ravi').id])
  assert.equal(by('asha').properties.hs_seniority, 'executive'); assert.equal(by('asha').properties.smart_data_tags, 'Event A\nDelegate')
})

test('an existing contact: gaps filled, nothing blanked, tags kept, owner and lifecycle untouched', async () => {
  const t = await setup()
  t.hs.add('contacts', { email: 'asha@bank.example', firstname: 'Aasha', lead_source: 'KonfHub', sub_industry_l2: 'Insurance', smart_data_tags: 'Event Z', phone: '+911', lifecyclestage: 'customer', hubspot_owner_id: '5' })
  assert.deepEqual((await t.send([person('asha', {}, { phone: null, city: '' })])).map(r => r.action), ['update'])
  const p = t.contacts()[0].properties
  assert.equal(p.firstname, 'Aasha'); assert.equal(p.jobtitle, 'Director'); assert.equal(p.phone, '+911')
  assert.equal(p.lead_source, 'KonfHub;DRT Bulk Upload'); assert.equal(p.sub_industry_l2, 'Insurance;Banks'); assert.equal(p.smart_data_tags, 'Event Z\nEvent A\nDelegate')
  assert.equal(p.lifecyclestage, 'customer'); assert.equal(p.hubspot_owner_id, '5')
})

test('a differing value changes only when ours is newer, and the old one is kept for undo', async () => {
  const t = await setup(), rec = t.hs.add('contacts', { email: 'asha@bank.example', jobtitle: 'Analyst', firstname: 'asha' })
  await t.send([person('asha', { checkedAt: '2020-01-01T00:00:00Z' })]); assert.equal(rec.properties.jobtitle, 'Analyst')
  await t.send([person('asha', { checkedAt: new Date(Date.now() + 1000).toISOString() })]); assert.equal(rec.properties.jobtitle, 'Director')
  const entries = t.log.filter(l => l.object === 'contact' && l.action === 'update').reverse()
  assert.equal(entries[0].changes.jobtitle.old, 'Analyst')
  rec.properties.country = 'Qatar'   // somebody edited this after us
  await t.api.restore('contact', entries); assert.equal(rec.properties.jobtitle, 'Analyst'); assert.equal(rec.properties.country, 'Qatar'); assert.equal(rec.properties.smart_data_tags, null)
})

test('the same LinkedIn profile with another email goes to review, and is only updated once DRT says so', async () => {
  const t = await setup(), rec = t.hs.add('contacts', { email: 'asha@old.example', linkedin: 'https://www.linkedin.com/in/asha/' })
  const [r] = await t.send([person('asha')]); assert.equal(r.action, 'review'); assert.match(r.why!, /asha@old\.example/); assert.equal(t.contacts().length, 1)
  const [again] = await t.send([person('asha', { keepHubspotEmail: true })]); assert.equal(again.action, 'update'); assert.equal(rec.properties.email, 'asha@old.example')
  // The address HubSpot keeps was never checked by us.
  assert.equal(rec.properties.email_check_result ?? null, null); const l = t.hs.state.lists as never as Record<string, { ids: string[] }>; assert.deepEqual([l[t.lists.ready].ids, l[t.lists.risky].ids], [[], [rec.id]])
})

test('unsubscribed and hard bounced people are left alone and out of the lists', async () => {
  const t = await setup(); t.hs.add('contacts', { email: 'asha@bank.example', hs_email_optout: 'true' }); t.hs.add('contacts', { email: 'x@y.example', linkedin: 'https://www.linkedin.com/in/ravi', hs_email_hard_bounce_reason_enum: 'UNKNOWN_USER' })
  const r = await t.send([person('asha'), person('ravi')]); assert.deepEqual(r.map(x => x.action), ['skip', 'skip']); assert.ok(Object.values(t.hs.state.lists).every(l => !(l as { ids: [] }).ids.length)); assert.equal(Object.keys(t.hs.state.companies).length, 0)
})

test("an address that is someone's second email updates that contact; one refused person does not stop the others", async () => {
  const t = await setup(), rec = t.hs.add('contacts', { email: 'main@bank.example' }, ['asha@bank.example'])
  t.hs.state.next = 5000
  const bad = person('ravi'); const plain = t.hs.call
  t.hs.call = plain
  const api = makeHubSpot((async (m: string, p: string, b: { properties?: { firstname?: string }; inputs?: { properties: { firstname?: string } }[] }) => p.includes('contacts') && (b?.properties?.firstname === 'ravi' || (p.endsWith('create') && b.inputs!.some(i => i.properties.firstname === 'ravi'))) ? { status: 400, body: { message: 'bad value' } } : plain(m, p, b)) as never, MAP, await readDefs(plain as never, MAP))
  const r = await api.send([person('asha'), bad, person('mina')], t.lists, t.store as never)
  assert.deepEqual(Object.fromEntries(r.map(x => [x.id, x.action])), { ravi: 'failed', asha: 'update', mina: 'create' }); assert.equal(rec.properties.jobtitle, 'Director'); assert.equal(rec.properties.email, 'main@bank.example')
})

test('stopped half way, a second run finishes without duplicates', async () => {
  const t = await setup(); let once = true
  ;(t.hs.state as { fail?: (m: string, p: string) => boolean }).fail = (_m, p) => p.includes('associate') && once && !(once = false)
  await assert.rejects(t.send([person('asha')])); await t.send([person('asha')])
  assert.equal(t.contacts().length, 1); assert.equal((t.hs.state as never as { links: [] }).links.length, 1); assert.equal((Object.values(t.hs.state.lists)[0] as { ids: [] }).ids.length, 1)
})

test('list names that are taken get the request number', async () => {
  const t = await setup(); const again = await t.api.makeList('E | R | Ready', 9)
  assert.notEqual(again, t.lists.ready); assert.equal(await t.api.makeList('E | R | Ready', 9), again)
})

test('owner, lifecycle, consent and email settings can never be mapped; a choice HubSpot does not have is not sent', () => {
  for (const p of ['email', 'hubspot_owner_id', 'lifecyclestage', 'magure_lifecycle__stage', 'consent_ai', 'hs_email_optout', 'cf_dnc_screening_result', 'hs_legal_basis']) assert.ok(NEVER.test(p), p)
  assert.ok(!NEVER.test('jobtitle') && !NEVER.test('email_check_result'))
  assert.deepEqual(changesFor('contact', { l2: ['Made up'], jobTitle: 'CTO' }, null, null, { 'contact.jobTitle': 'lifecyclestage' }, { sub_industry_l2: { type: 'enumeration', fieldType: 'checkbox', options: [] }, lifecyclestage: { type: 'string', fieldType: 'text', options: [] } }), {})
})

test('a company HubSpot refuses stops only its own people, and a new company is never created twice', async () => {
  const t = await setup(), other = (n: string, d: string, id?: string, hubspotId?: string) => { const p = person(n); return { ...p, company: { ...p.company, domain: d, id, hubspotId, values: { name: d } } } }
  const saved: Record<string, string> = {}, store = { ...t.store, company: async (id: string, h: string) => { saved[id] = h } }
  let hidden = true   // HubSpot's search does not show a new company at once
  const api = makeHubSpot((async (m: string, p: string, b: { properties?: { domain?: string } }) => p === '/crm/v3/objects/companies' && b.properties?.domain === 'bad.example' ? { status: 400, body: { message: 'not valid' } } : p.endsWith('companies/search') && hidden ? { status: 200, body: { results: [] } } : t.hs.call(m, p, b)) as never, MAP, await readDefs(t.hs.call as never, MAP))
  const r = await api.send([other('asha', 'bank.example', 'c1'), other('ravi', 'bad.example', 'c2')], t.lists, store as never)
  assert.deepEqual(Object.fromEntries(r.map(x => [x.id, x.action])), { asha: 'create', ravi: 'failed' }); assert.match(r.find(x => x.id === 'ravi')!.why!, /refused the company/)
  await api.send([other('mina', 'bank.example', 'c1')], t.lists, store as never)   // same worker, moments later
  const next = makeHubSpot((async (m: string, p: string, b: unknown) => p.endsWith('companies/search') && hidden ? { status: 200, body: { results: [] } } : t.hs.call(m, p, b)) as never, MAP, await readDefs(t.hs.call as never, MAP))
  await next.send([other('leela', 'bank.example', 'c1', saved.c1)], t.lists, store as never)   // after a restart
  hidden = false
  assert.equal(Object.keys(t.hs.state.companies).length, 1)
})

test('an old soft bounce stops nobody; when the most recent email bounced the person is sent, but as risky', async () => {
  const t = await setup(), add = (n: string, bounce: string, delivered: string) => { const r = t.hs.add('contacts', { email: `${n}@bank.example`, hs_email_bounce: '1', hs_email_delivered: '99' }) as unknown as { id: string; properties: Record<string, string | null>; history: Record<string, unknown> }; r.history.hs_email_bounce = [{ value: '1', timestamp: bounce }]; r.history.hs_email_delivered = [{ value: '99', timestamp: delivered }]; return r }
  const old = add('asha', '2025-12-16T12:00:00Z', '2026-12-14T09:00:00Z'), late = add('ravi', '2026-12-16T19:00:00Z', '2026-11-18T05:00:00Z')
  const r = await t.send([person('asha'), person('ravi')]), l = t.hs.state.lists as never as Record<string, { ids: string[] }>
  assert.deepEqual(r.map(x => [x.id, x.action, !!x.bounced]).sort(), [['asha', 'update', false], ['ravi', 'update', true]])
  assert.deepEqual([l[t.lists.ready].ids, l[t.lists.risky].ids], [[old.id], [late.id]]); assert.deepEqual([old, late].map(x => x.properties.email_check_result), ['Good', 'Risky'])
  assert.ok(!lastBounced({}) && !lastBounced(undefined) && !lastBounced({ hs_email_bounce: [{ value: '0', timestamp: '2026-12-16T19:00:00Z' }] }))
  assert.ok(lastBounced({ hs_email_bounce: [{ value: '1', timestamp: '2026-12-16T19:00:00Z' }] }))   // never delivered
  const same = '2025-12-16T12:36:06.146Z'; assert.ok(!lastBounced({ hs_email_bounce: [{ value: '1', timestamp: same }], hs_email_delivered: [{ value: '90', timestamp: same }] }))   // both counts copied in when the contact was made
})

test('a HubSpot company with a clearly different name is not touched, and its people wait for DRT', async () => {
  const t = await setup(), wrong = t.hs.add('companies', { name: 'Brics Chamber of Commerce', domain: 'bank.example' }), known = t.hs.add('contacts', { email: 'ravi@bank.example', jobtitle: 'Analyst' }), links = () => (t.hs.state as never as { links: { from: string; to: string }[] }).links
  const named = (n: string, more: object = {}) => { const p = person(n); return { ...p, company: { ...p.company, values: { ...p.company.values, name: 'Acme Trading' }, ...more } } }
  const other = { ...named('mina'), company: { ...person('mina').company, domain: 'fine.example', values: { name: 'Fine' } } }
  const plan = await t.api.plan([named('asha'), named('ravi')]); assert.deepEqual([...plan.values()].map(x => x.action), ['company', 'company'])
  const r = await t.send([named('asha'), named('ravi'), other]); assert.deepEqual(Object.fromEntries(r.map(x => [x.id, x.action])), { asha: 'company', ravi: 'company', mina: 'create' }); assert.match(r.find(x => x.id === 'asha')!.why!, /"Brics Chamber of Commerce" at bank\.example, not "Acme Trading"/)
  assert.deepEqual(wrong.properties, { name: 'Brics Chamber of Commerce', domain: 'bank.example' }); assert.equal(known.properties.jobtitle, 'Analyst'); assert.ok(!links().some(l => l.to === wrong.id)); assert.equal(t.contacts().length, 2)
  // DRT chooses another record: that one is filled and linked, whatever its website says.
  const right = t.hs.add('companies', { name: 'Acme', domain: 'acme.example', sub_industry_l2: 'Insurance' })
  assert.equal((await t.send([named('asha', { hubspotId: right.id })]))[0].action, 'create'); assert.equal(right.properties.sub_industry_l2, 'Insurance;Banks'); assert.equal(right.properties.domain, 'acme.example'); assert.deepEqual(links().filter(l => l.to === right.id).length, 1); assert.equal(wrong.properties.sub_industry_l2 ?? null, null)
})

test('DRT says HubSpot has no such company: one new company is made, once', async () => {
  const t = await setup(); t.hs.add('companies', { name: 'Brics Chamber of Commerce', domain: 'bank.example' }); const mine = (n: string) => { const p = person(n); return { ...p, company: { ...p.company, asNew: true, values: { name: 'Acme Trading' } } } }
  await t.send([mine('asha'), mine('ravi')]); const next = makeHubSpot(t.hs.call as never, MAP, await readDefs(t.hs.call as never, MAP)); await next.send([mine('mina')], t.lists, t.store as never)
  assert.deepEqual(Object.values(t.hs.state.companies as Record<string, { properties: { name: string } }>).map(c => c.properties.name), ['Brics Chamber of Commerce', 'Acme Trading'])
})

test('of several companies at one website, the one with our name is used', async () => {
  const t = await setup(); t.hs.add('companies', { name: 'Bank Resort Bali', domain: 'bank.example' }); t.hs.add('companies', { name: 'Somebody Else', domain: 'bank.example' }); const hit = t.hs.add('companies', { name: 'Zeta Ltd', domain: 'bank.example' }), p = person('asha')
  await t.send([{ ...p, company: { ...p.company, values: { name: 'Zeta' } } }]); assert.deepEqual((t.hs.state as never as { links: { to: string }[] }).links.map(l => l.to), [hit.id])
})
