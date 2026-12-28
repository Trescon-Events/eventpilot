import test from 'node:test'
import assert from 'node:assert/strict'
import { enrich, type EngineDeps, type EnrichResult, type Person } from './engine'
import { paidCall, Uncertain, OutOfCredits, NotCharged, type LedgerStore, type LedgerRow } from './ledger'
import { verdict } from './email-rules'
import { linkedinKey, domainOf } from './normalize'
import { liveProviders, type Providers } from './providers'

function memoryLedger() {
  const rows: (LedgerRow & { key: string; dead?: boolean; credits: number })[] = []
  const store: LedgerStore = {
    live: async k => rows.find(r => r.key === k && r.status !== 'failed' && !r.dead) ?? null,
    begin: async m => { const id = String(rows.length); rows.push({ id, key: m.callKey, status: 'pending', response: null, createdAt: new Date().toISOString(), credits: 0 }); return id },
    finish: async (id, p) => { Object.assign(rows[+id], p) },
    supersede: async id => { rows[+id].dead = true },
  }
  return { rows, store }
}

const calls: string[] = []
const fake = (over: Partial<Providers> = {}): Providers => ({
  apolloMatch: async () => { calls.push('apollo'); return { credits: 1, value: { firstName: 'Asha', lastName: 'Rao', jobTitle: 'CTO', linkedinUrl: 'https://linkedin.com/in/asha-rao', company: { name: 'Acme', domain: 'acme.com' }, emails: ['asha@acme.com'] } } },
  apolloPhone: async () => { calls.push('apolloPhone'); return { credits: 8, value: [{ phone: '+911', kind: 'mobile', doNotCall: false }] } },
  lushaEmail: async () => { calls.push('lusha'); return { credits: 2, value: null } },
  lushaPhone: async () => { calls.push('lushaPhone'); return { credits: 0, value: [] } },
  millionVerifier: async () => { calls.push('mv'); return { credits: 1, value: { result: 'ok', quality: 'good' } } },
  zeroBounce: async () => { calls.push('zb'); return { credits: 1, value: { status: 'valid' } } },
  ...over,
})
const deps = (over: Partial<EngineDeps> = {}, ledger = memoryLedger()): EngineDeps => ({ providers: fake(), ledger: ledger.store, hubspot: async () => null, records: async () => null, ...over })
const run = async (d: EngineDeps, opts = {}) => (await enrich({ linkedinUrl: 'https://www.linkedin.com/in/Asha-Rao/?x=1' }, opts, d)) as EnrichResult

test('email verdicts follow PRD 4.2', () => {
  assert.equal(verdict({ result: 'ok', quality: 'good' }, null), 'good')
  assert.equal(verdict({ result: 'catch_all', quality: 'risky' }, { status: 'catch-all' }), 'risky')
  assert.equal(verdict({ result: 'unknown', quality: '' }, { status: 'unknown' }), 'unknown')
  assert.equal(verdict({ result: 'invalid', quality: 'bad' }, null), 'invalid')
  assert.equal(verdict(null, null), 'unknown')
})

test('links and domains are cleaned', () => {
  assert.equal(linkedinKey('in.linkedin.com/in/Jos%C3%A9-P/'), 'josé-p')
  assert.equal(linkedinKey('https://linkedin.com/company/acme'), null)
  assert.equal(domainOf('https://www.Acme.co.in/about'), 'acme.co.in')
})

test('stops as soon as the fields are filled, and the second lookup costs nothing', async () => {
  calls.length = 0
  const ledger = memoryLedger()
  const first = await run(deps({}, ledger))
  assert.equal(first.outcome, 'found'); assert.equal(first.credits, 2)
  assert.deepEqual(calls, ['apollo', 'mv'])
  calls.length = 0
  const second = await run(deps({}, ledger))
  assert.equal(second.credits, 0); assert.deepEqual(calls, [])
})

test('records verified within 90 days are reused without any call', async () => {
  calls.length = 0
  const held: Person = { firstName: 'A', lastName: 'B', jobTitle: 'CEO', company: { name: 'C' }, email: { address: 'a@c.com', status: 'good', source: 'import', checkedAt: new Date().toISOString() }, phones: [] }
  const r = await run(deps({ records: async () => held }))
  assert.equal(r.fromRecords, true); assert.equal(r.credits, 0); assert.deepEqual(calls, [])
})

test('unsubscribed in HubSpot is not enriched', async () => {
  calls.length = 0
  const r = await run(deps({ hubspot: async () => ({ hubspotId: '1', person: { emails: [] }, phones: [], doNotContact: 'Unsubscribed' }) }))
  assert.equal(r.blocked, 'Unsubscribed'); assert.deepEqual(calls, [])
})

test('an address that will bounce is never shown, and another is looked for', async () => {
  calls.length = 0
  const r = await run(deps({ providers: fake({ millionVerifier: async () => ({ credits: 1, value: { result: 'invalid', quality: 'bad' } }), zeroBounce: async () => ({ credits: 1, value: { status: 'invalid' } }) }) }))
  assert.equal(r.person.email, undefined); assert.equal(r.outcome, 'partly_found'); assert.ok(calls.includes('lusha'))
})

test('phones: Lusha first, then Apollo, only when asked', async () => {
  calls.length = 0
  await run(deps())
  assert.ok(!calls.some(c => c.endsWith('Phone')))
  calls.length = 0
  const r = await run(deps(), { wantsPhone: true })
  assert.deepEqual(calls.filter(c => c.endsWith('Phone')), ['lushaPhone', 'apolloPhone'])
  assert.equal(r.person.phones[0].source, 'apollo')
})

test('nothing found says not found', async () => {
  const none = async () => ({ credits: 0, value: null })
  const r = await run(deps({ providers: fake({ apolloMatch: none, lushaEmail: none }) }))
  assert.equal(r.outcome, 'not_found')
})

test('a crash after the provider answered repeats no paid call; a lost answer is not bought again', async () => {
  const { store, rows } = memoryLedger()
  let bought = 0
  const meta = { provider: 'apollo', operation: 'email', callKey: 'k' }
  const buy = () => paidCall(store, meta, async () => { bought++; return { value: 'v', credits: 1 } })
  await buy(); await buy()
  assert.equal(bought, 1)
  rows[0].status = 'pending'; rows[0].createdAt = new Date(Date.now() - 3600_000).toISOString()   // died before recording
  await assert.rejects(buy, Uncertain)
  assert.equal(bought, 1)
})

test('a call that was certainly not charged can be retried', async () => {
  const { store } = memoryLedger()
  const meta = { provider: 'lusha', operation: 'email', callKey: 'k' }
  await assert.rejects(paidCall(store, meta, async () => { throw new OutOfCredits('Lusha') }), OutOfCredits)
  assert.equal((await paidCall(store, meta, async () => ({ value: 1, credits: 1 }))).value, 1)
})

test('in a background job a failure reaches the worker', async () => {
  const d = deps({ providers: fake({ apolloMatch: async () => { throw new OutOfCredits('Apollo') } }) })
  await assert.rejects(run(d, { jobId: 'j1' }), OutOfCredits)
})

test('adapters read provider responses and report missing keys without calling out', async () => {
  const reply = (body: unknown, status = 200) => (async () => new Response(JSON.stringify(body), { status })) as unknown as typeof fetch
  const apollo = await liveProviders({ APOLLO_API_KEY: 'k' }, reply({ person: { first_name: 'A', email: 'A@x.com', organization: { name: 'X', primary_domain: 'x.com' } } })).apolloMatch({})
  assert.deepEqual(apollo.value?.emails, ['a@x.com']); assert.equal(apollo.credits, 1)
  const lusha = await liveProviders({ LUSHA_API_KEY: 'k' }, reply({ results: [{ phones: [{ number: '+1', type: 'mobile', doNotCall: true }] }], billing: { creditsCharged: 6 } })).lushaPhone({ email: 'a@x.com' })
  assert.equal(lusha.credits, 6); assert.equal(lusha.value[0].doNotCall, true)
  await assert.rejects(liveProviders({ LUSHA_API_KEY: 'k' }, reply({}, 402)).lushaPhone({ email: 'a@x.com' }), OutOfCredits)
  await assert.rejects(liveProviders({}, reply({})).zeroBounce('a@x.com'), NotCharged)
})
