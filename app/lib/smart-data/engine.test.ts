import test from 'node:test'
import assert from 'node:assert/strict'
import { enrich, type EngineDeps, type EnrichResult, type Person } from './engine'
import { paidCall, Uncertain, OutOfCredits, NotCharged, type LedgerStore, type LedgerRow } from './ledger'
import { verdict } from './email-rules'
import { linkedinKey, domainOf, sameCompany } from './normalize'
import { dueAlerts, readBalances } from './credits'
import { liveProviders, type Providers } from './providers'

function memoryLedger() {
  const rows: (LedgerRow & { key: string; dead?: boolean; credits: number })[] = []
  const store: LedgerStore = {
    live: async k => rows.find(r => r.key === k && r.status !== 'failed' && !r.dead) ?? null,
    begin: async m => { const id = String(rows.length); rows.push({ id, key: m.callKey, status: 'pending', response: null, createdAt: new Date().toISOString(), credits: 0 }); return id },
    finish: async (id, p) => { Object.assign(rows[+id], p) },
    supersede: async id => { rows[+id].dead = true },
    setRef: async (id, ref) => { rows[+id].ref = ref },
  }
  return { rows, store }
}

const calls: string[] = []
const fake = (over: Partial<Providers> = {}): Providers => ({
  apolloMatch: async () => { calls.push('apollo'); return { credits: 1, value: { firstName: 'Asha', lastName: 'Rao', jobTitle: 'CTO', linkedinUrl: 'https://linkedin.com/in/asha-rao', company: { name: 'Acme', domain: 'acme.com' }, emails: ['asha@acme.com'] } } },
  apolloPhoneStart: async () => { calls.push('apolloPhone'); return { ref: 'r1' } },
  apolloPhoneResult: async () => ({ credits: 5, value: [{ phone: '+911', kind: 'mobile', doNotCall: false }] }),
  lushaEmail: async () => { calls.push('lusha'); return { credits: 2, value: null } },
  lushaPhone: async () => { calls.push('lushaPhone'); return { credits: 0, value: [] } },
  millionVerifier: async () => { calls.push('mv'); return { credits: 1, value: { result: 'ok', quality: 'good' } } },
  zeroBounce: async () => { calls.push('zb'); return { credits: 1, value: { status: 'valid' } } },
  ...over,
})
const deps = (over: Partial<EngineDeps> = {}, ledger = memoryLedger()): EngineDeps => ({ providers: fake(), ledger: ledger.store, hubspot: async () => null, records: async () => null, phoneWaits: [], ...over })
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
  const lusha = await liveProviders({ LUSHA_API_KEY: 'k' }, reply({ results: [{ phones: [{ number: '+12025550123', type: 'mobile', doNotCall: true }] }], billing: { creditsCharged: 6 } })).lushaPhone({ email: 'a@x.com' })
  assert.equal(lusha.credits, 6); assert.equal(lusha.value[0].doNotCall, true)
  await assert.rejects(liveProviders({ LUSHA_API_KEY: 'k' }, reply({}, 402)).lushaPhone({ email: 'a@x.com' }), OutOfCredits)
  await assert.rejects(liveProviders({}, reply({})).zeroBounce('a@x.com'), NotCharged)
})

test('Apollo phone: the real reply shape gives reported credits, do-not-call and empty balance', async () => {
  const reply = (body: object, status = 200) => liveProviders({ APOLLO_API_KEY: 'k' }, (async () => new Response(JSON.stringify(body), { status })) as unknown as typeof fetch)
  assert.deepEqual(await reply({ phone_enrichment: { status: 'pending' }, request_id_str: '77' }).apolloPhoneStart({ email: 'a@x.com' }), { ref: '77' })
  assert.equal(await reply({ error_code: 'result_pending' }, 404).apolloPhoneResult('77'), null)
  const done = { webhook_result: { credits_consumed: 5, people: [{ phone_numbers: [{ sanitized_number: '+919876543210', type_cd: 'mobile', dnc_status_cd: 'found' }] }] } }
  assert.deepEqual(await reply(done).apolloPhoneResult('77'), { value: [{ phone: '+919876543210', kind: 'mobile', doNotCall: true }], credits: 6, estimated: false })
  await assert.rejects(reply({ webhook_result: { failure_reason: 'you ran out of mobile number credits', people: [] } }).apolloPhoneResult('77'), OutOfCredits)
})

test('a slow Apollo phone is collected later and paid for once', async () => {
  const ledger = memoryLedger(); let ready = false; calls.length = 0
  const d = deps({ providers: fake({ apolloPhoneResult: async () => (ready ? { credits: 5, value: [{ phone: '+919876543210', kind: 'mobile', doNotCall: false }] } : null) }) }, ledger)
  const first = await run(d, { wantsPhone: true })
  assert.equal(first.phonePending, true); assert.equal(first.person.phones.length, 0); assert.equal(first.person.email?.status, 'good')
  ready = true
  const second = await run(d, { wantsPhone: true, jobId: 'j' })
  assert.equal(second.person.phones.length, 1); assert.equal(second.credits, 5)
  assert.equal(calls.filter(c => c === 'apolloPhone').length, 1)
})

test('a namesake at another company is not used, and no phone is bought without a LinkedIn link', async () => {
  calls.length = 0
  const other = async () => ({ credits: 1, value: { firstName: 'Asha', lastName: 'Rao', jobTitle: 'Engineer', linkedinUrl: 'https://linkedin.com/in/other-asha', company: { name: 'Accelya', domain: 'accelya.com' }, emails: ['asha.rao@accelya.com'] } })
  const r = (await enrich({ firstName: 'Asha', lastName: 'Rao', company: 'Cedar Management Consulting International' }, { wantsPhone: true }, deps({ providers: fake({ apolloMatch: other, lushaEmail: other }) }))) as EnrichResult
  assert.equal(r.person.email ?? null, null); assert.equal(r.person.linkedinUrl ?? null, null); assert.equal(r.person.phones.length, 0)
  assert.ok(!calls.includes('mv') && !calls.includes('lushaPhone') && !calls.includes('apolloPhone'))
})

test('companies are matched by name, website or initials', () => {
  assert.ok(sameCompany({ name: 'Acme Holdings Ltd' }, { name: 'ACME' }) && sameCompany({ name: 'Travel With Flair' }, { domain: 'travelwithflair.co.za' }) && sameCompany({ name: 'State Bank of India' }, { domain: 'sboi.co.in' }))
  assert.ok(!sameCompany({ name: 'Reliance Industries Limited' }, { name: 'CDK Global', domain: 'cdk.com' }) && !sameCompany({ name: 'Capital.com' }, { domain: 'capitalvia.com' }))
})

test('in a background job, Lusha out of credits moves on to Apollo for the phone', async () => {
  const r = await run(deps({ providers: fake({ lushaPhone: async () => { throw new OutOfCredits('lusha') } }) }), { wantsPhone: true, jobId: 'j' })
  assert.equal(r.person.phones.length, 1); assert.ok(r.notes.some(n => n.includes('Lusha is out of credits')))
})

test('credit warnings: once per level, again after a new cycle, never on a failed read', async () => {
  const limits = { apolloAlertFirst: 70, apolloAlertSecond: 90, lushaAlertLeft: 5000 }, none = { apollo: 0, lusha: 0 }
  const at = (used: number, left: number) => ({ apollo: { used, total: 100, left: 100 - used }, lusha: { used: 0, total: 9000, left } })
  assert.equal(dueAlerts(at(69, 5001), limits, none).alerts.length, 0)
  const first = dueAlerts(at(70, 5000), limits, none)
  assert.equal(first.alerts.length, 2)
  assert.equal(dueAlerts(at(80, 4000), limits, first.state).alerts.length, 0)
  assert.equal(dueAlerts(at(90, 4000), limits, first.state).alerts.length, 1)
  assert.deepEqual(dueAlerts({ apollo: null, lusha: null }, limits, first.state), { alerts: [], state: first.state })
  assert.deepEqual(dueAlerts(at(5, 9000), limits, first.state).state, none)
  const real = await readBalances({ APOLLO_API_KEY: 'k', LUSHA_API_KEY: 'k' }, (async (u: string) => new Response(JSON.stringify(u.includes('apollo') ? { num_credits_remaining: 166687, effective_num_lead_credits: 180005 } : { usage: { credits: { total: 250034, remaining: 21459 } } }))) as unknown as typeof fetch)
  assert.equal(real.apollo?.used, 13318); assert.equal(real.lusha?.left, 21459)
})
