import test from 'node:test'
import assert from 'node:assert/strict'
import { enrich, type EngineDeps, type EnrichResult, type Person } from './engine'
import { paidCall, Uncertain, OutOfCredits, NotCharged, Waiting, paidLater, type LedgerStore, type LedgerRow } from './ledger'
import { verdict, zbReusable } from './email-rules'
import { linkedinKey, domainOf, sameCompany, samePersonName, companyKey } from './normalize'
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
  apolloCompany: async () => ({ credits: 1, value: [] }),
  zeroBounce: async () => { calls.push('zb'); return { credits: 1, value: { status: 'valid' } } },
  ...over,
})
const deps = (over: Partial<EngineDeps> = {}, ledger = memoryLedger()): EngineDeps => ({ providers: fake(), ledger: ledger.store, hubspot: async () => null, records: async () => null, phoneWaits: [], busyWaits: [], ...over })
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
  const held: Person = { detailsAt: new Date().toISOString(), firstName: 'A', lastName: 'B', jobTitle: 'CEO', company: { name: 'C' }, email: { address: 'a@c.com', status: 'good', source: 'import', checkedAt: new Date().toISOString() }, phones: [] }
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

const ago = (days: number) => new Date(Date.now() - days * 864e5).toISOString()
const heldPerson = (over: Partial<Person> = {}): Person => ({ id: 'c1', detailsAt: ago(1), firstName: 'Asha', lastName: 'Rao', jobTitle: 'CTO', linkedinUrl: 'https://www.linkedin.com/in/asha-rao', company: { name: 'Acme', domain: 'acme.com', country: 'India' }, email: { address: 'asha@acme.com', status: 'good', source: 'import', checkedAt: ago(120) }, phones: [], ...over })
const byName = async (d: EngineDeps, opts = {}, company = 'Acme Ltd') => (await enrich({ firstName: 'Asha', lastName: 'Rao', company }, opts, d)) as EnrichResult

test('an address held as good that now bounces is not shown, and is marked bad', async () => {
  const r = await run(deps({ records: async () => heldPerson(), providers: fake({ millionVerifier: async () => ({ credits: 1, value: { result: 'invalid', quality: 'bad' } }), zeroBounce: async () => ({ credits: 1, value: { status: 'invalid' } }) }) }))
  assert.equal(r.person.email, null); assert.deepEqual(r.person.badEmails, ['asha@acme.com'])
})

test('an old good address is checked again before anything is bought, and is not called good if the check fails', async () => {
  calls.length = 0
  const ok = await run(deps({ records: async () => heldPerson() }))
  assert.equal(ok.person.email?.status, 'good'); assert.deepEqual(calls, ['mv'])
  const down = async () => { throw new NotCharged('not set up') }
  const r = await run(deps({ records: async () => heldPerson(), providers: fake({ millionVerifier: down, zeroBounce: down, apolloMatch: async () => ({ credits: 0, value: null }) }) }))
  assert.equal(r.person.email?.status, 'unknown')
})

test('MillionVerifier missing: ZeroBounce checks alone', async () => {
  const r = await run(deps({ providers: fake({ millionVerifier: async () => { throw new NotCharged('MillionVerifier is not set up') } }) }), { jobId: 'j' })
  assert.equal(r.person.email?.status, 'good')
})

test('by name, then by link, then by another spelling of the company: paid once', async () => {
  const ledger = memoryLedger(); calls.length = 0
  await byName(deps({}, ledger)); await run(deps({}, ledger)); await byName(deps({}, ledger), {}, 'ACME')
  assert.equal(calls.filter(c => c === 'apollo').length, 1)
  assert.equal(companyKey('Acme Pvt. Ltd.'), companyKey('acme'))
})

test('a phone held under the link is not bought again when asked by name', async () => {
  calls.length = 0
  const r = await byName(deps({ records: async () => heldPerson({ email: { address: 'asha@acme.com', status: 'good', source: 'x', checkedAt: ago(1) }, phones: [{ phone: '+911234567', kind: 'mobile', doNotCall: false, source: 'lusha' }] }) }), { wantsPhone: true })
  assert.equal(r.fromRecords, true); assert.deepEqual(calls, [])
})

test('a job change replaces title and company together; two companies are never mixed', async () => {
  const beta = async () => ({ credits: 1, value: { firstName: 'Asha', lastName: 'Rao', jobTitle: 'CEO', linkedinUrl: null, company: { name: 'Beta', domain: 'beta.com' }, emails: ['asha@beta.com'] } })
  const r = await run(deps({ records: async () => heldPerson({ email: null }), providers: fake({ apolloMatch: beta }) }))
  assert.equal(r.person.jobTitle, 'CEO'); assert.deepEqual(r.person.company, { name: 'Beta', domain: 'beta.com' })
})

test('while another lookup is buying, the next provider is not paid as well', async () => {
  for (const [op, opts] of [['lusha:phone', { wantsPhone: true }], ['apollo:email', {}]] as const) {
    const ledger = memoryLedger(); calls.length = 0
    await ledger.store.begin({ provider: 'x', operation: 'x', callKey: `${op}:li:asha-rao` })
    const r = await run(deps({}, ledger), opts)
    assert.ok(!calls.includes('apolloPhone') && !calls.includes('lusha')); assert.ok(r.notes.some(n => n.includes('someone else right now')))
  }
})

test('someone who unsubscribed is stopped even when only their name was given, and even from our own records', async () => {
  const hubspot = async (q: { linkedinUrl?: string | null }) => q.linkedinUrl ? { hubspotId: '1', person: { emails: [] }, phones: [], doNotContact: 'Unsubscribed' } : null
  assert.equal((await byName(deps({ hubspot }))).blocked, 'Unsubscribed')
  assert.equal((await run(deps({ hubspot, records: async () => heldPerson({ email: { address: 'a@acme.com', status: 'good', source: 'x', checkedAt: ago(1) } }) }))).blocked, 'Unsubscribed')
})

test('a name nobody found is not found, whatever company was typed', async () => {
  const none = async () => ({ credits: 0, value: null })
  assert.equal((await byName(deps({ providers: fake({ apolloMatch: none, lushaEmail: none }) }))).outcome, 'not_found')
})

test('an unfinished check is not repeated within a day, and a reused check keeps its own date', async () => {
  const ledger = memoryLedger(); let mv = 0
  const providers = fake({ millionVerifier: async () => { mv++; return { credits: 0, value: { result: 'unknown', quality: '' } } }, zeroBounce: async () => ({ credits: 0, value: { status: 'unknown' } }) })
  await run(deps({ providers }, ledger)); await run(deps({ providers }, ledger)); assert.equal(mv, 1)
  const l2 = memoryLedger(); await run(deps({}, l2)); for (const r of l2.rows) r.createdAt = ago(60)
  assert.ok(Date.parse((await run(deps({}, l2))).person.email!.checkedAt!) < Date.now() - 59 * 864e5)
})

test('late phone: a failed read keeps the paid request open; out of credits closes it so it can be asked again', async () => {
  const ledger = memoryLedger(), meta = { provider: 'apollo', operation: 'phone', callKey: 'k' }
  await assert.rejects(paidLater(ledger.store, meta, async () => ({ ref: '1' }), async () => { throw new Error('network') }, []), Waiting)
  assert.equal(ledger.rows[0].status, 'pending')
  await assert.rejects(paidLater(ledger.store, meta, async () => ({ ref: '2' }), async () => { throw new OutOfCredits('Apollo') }, []), OutOfCredits)
  assert.equal(ledger.rows[0].status, 'failed'); assert.equal(ledger.rows.length, 1)
})

test('people and companies that only share a common word are different', () => {
  assert.ok(!samePersonName('Mohammed Ali', 'Mohammed Khan') && !samePersonName('Syed Imran Ali', 'Syed Farhan Ali') && !samePersonName('Asha Rao', 'Vikram Rao'))
  assert.ok(samePersonName('Jon Smith', 'Jonathan Smith') && samePersonName('Mohammed Khan', 'Mohammed Ali Khan') && samePersonName('Khan, Mohammed', 'Mohammed Khan') && samePersonName('Md Ali', 'Mohammed Ali'))
  assert.ok(!sameCompany({ name: 'Dubai Islamic Bank' }, { name: 'Abu Dhabi Commercial Bank' }) && !sameCompany({ name: 'Abu Dhabi Islamic Bank' }, { name: 'First Abu Dhabi Bank' }) && !sameCompany({ name: 'Dubai Islamic Bank' }, { domain: 'dubai.ae' }))
  assert.ok(!sameCompany({ name: 'Standard Bank' }, { name: 'Standard Chartered Bank', domain: 'sc.com' }) && !sameCompany({ name: 'Apple' }, { name: 'Apple Bank', domain: 'applebank.com' }) && !sameCompany({ name: 'Delta Airlines' }, { name: 'Delta Electronics', domain: 'deltaww.com' }))
  assert.ok(sameCompany({ name: 'Acme' }, { name: 'Acme Dubai LLC' }) && sameCompany({ name: 'Abu Dhabi Islamic Bank' }, { name: 'Abu Dhabi Islamic Bank - Egypt' }))
  assert.ok(sameCompany({ name: 'Development Partners International' }, { name: 'Development Partners International (DPI)' }) && sameCompany({ name: 'Dubai Islamic Bank' }, { name: 'Dubai Islamic Bank PJSC' }) && sameCompany({ name: 'Abu Dhabi Islamic Bank' }, { name: 'ADIB', domain: 'adib.ae' }) && sameCompany({ name: 'Tata Consultancy Services' }, { name: 'TCS' }))
})

test('an old job is asked again, and an address from the earlier employer is only a last resort', async () => {
  const beta = (emails: string[]) => async () => { calls.push('apollo'); return { credits: 1, value: { firstName: 'Asha', lastName: 'Rao', jobTitle: 'CEO', company: { name: 'Beta', domain: 'beta.com' }, emails } } }
  const old = heldPerson({ detailsAt: ago(700), email: { address: 'asha@acme.com', status: 'risky', source: 'import', checkedAt: ago(700) } })
  calls.length = 0
  const r = await run(deps({ records: async () => old, providers: fake({ apolloMatch: beta(['asha@beta.com']) }) }))
  assert.equal(r.person.jobTitle, 'CEO'); assert.equal(r.person.company?.name, 'Beta'); assert.equal(r.person.email?.address, 'asha@beta.com'); assert.ok(fresh(r.person.detailsAt))
  const none = await run(deps({ records: async () => old, providers: fake({ apolloMatch: beta([]) }) }))
  assert.equal(none.person.email?.address, 'asha@acme.com'); assert.ok(none.notes.some(n => n.includes('earlier employer')))
})
const fresh = (iso?: string | null) => !!iso && Date.parse(iso) > Date.now() - 60_000

test('two public bodies in different places are different organisations', () => {
  for (const [x, y] of [['Dubai Police', 'Abu Dhabi Police'], ['Dubai Chamber', 'Sharjah Chamber'], ['Air India', 'Air Arabia'], ['Kuwait Petroleum', 'Bahrain Petroleum'], ['Bank of India', 'State Bank of India'], ['Dubai Municipality', 'Abu Dhabi Municipality']]) assert.ok(!sameCompany({ name: x }, { name: y }) && !sameCompany({ name: y }, { name: x }), `${x} / ${y}`)
  assert.ok(sameCompany({ name: 'Dubai Police' }, { name: 'Dubai Police' }) && sameCompany({ name: 'Infosys' }, { name: 'Infosys India Pvt Ltd' }))
})

test('answered from HubSpot: the next lookup is free too', async () => {
  calls.length = 0
  const hubspot = async () => ({ hubspotId: '9', person: { firstName: 'Asha', lastName: 'Rao', jobTitle: 'CTO', company: { name: 'Acme', domain: 'acme.com' }, emails: ['asha@acme.com'] }, phones: [], doNotContact: null })
  const first = await run(deps({ hubspot })); assert.equal(first.outcome, 'found'); assert.ok(!calls.includes('apollo'))
  calls.length = 0
  const second = await run(deps({ hubspot, records: async () => ({ ...first.person, id: 'c1' }) })); assert.equal(second.fromRecords, true); assert.deepEqual(calls, [])
})

test('an old job at the same company: refreshed once, old address re-checked', async () => {
  calls.length = 0
  const r = await run(deps({ records: async () => heldPerson({ detailsAt: ago(200) }), providers: fake({ apolloMatch: async () => { calls.push('apollo'); return { credits: 1, value: { jobTitle: 'CTO', company: { name: 'Acme' }, emails: [] } } } }) }))
  assert.equal(r.person.email?.status, 'good'); assert.equal(r.person.email?.address, 'asha@acme.com'); assert.deepEqual(calls, ['apollo', 'mv']); assert.equal(r.person.company?.domain, 'acme.com')
})

test('asked by name under another company spelling: what we hold under the link is used, not bought again', async () => {
  calls.length = 0
  const mine = heldPerson({ company: { id: 'co1', name: 'Acme', domain: 'acme.com' }, phones: [{ phone: '+911234567', kind: 'mobile', doNotCall: false, source: 'import' }] })
  const r = await byName(deps({ records: async q => (q.linkedinUrl ? mine : null) }), { wantsPhone: true }, 'acme.com')
  assert.equal(r.person.id, 'c1'); assert.equal(r.person.company?.id, 'co1'); assert.equal(r.person.phones.length, 1)
  assert.ok(!calls.includes('lushaPhone') && !calls.includes('apolloPhone'))
})

/* Release 3: the email finder. */
const team = [['Omar', 'Said'], ['Lena', 'Vogt'], ['Ivan', 'Petrov']].map(([firstName, lastName]) => ({ firstName, lastName, email: `${firstName}.${lastName}@acme.com`.toLowerCase(), status: 'good' }))
const bare: Partial<Providers> = { apolloMatch: async () => ({ credits: 1, value: { firstName: 'Asha', lastName: 'Rao', jobTitle: 'CTO', linkedinUrl: 'https://linkedin.com/in/asha-rao', company: { name: 'Acme', domain: 'acme.com' }, emails: [] } }) }
test('with no email anywhere, one is worked out from colleagues and used only when the check says good', async () => {
  const good = await run(deps({ providers: fake(bare), colleagues: async () => team }))
  assert.equal(good.person.email?.address, 'asha.rao@acme.com'); assert.equal(good.person.email?.status, 'good'); assert.equal(good.person.email?.source, 'email finder')
  for (const [mv, zb] of [['catch_all', 'catch-all'], ['unknown', 'unknown'], ['invalid', 'invalid']]) {
    const r = await run(deps({ providers: fake({ ...bare, millionVerifier: async () => ({ credits: 1, value: { result: mv, quality: '' } }), zeroBounce: async () => ({ credits: 1, value: { status: zb } }) }), colleagues: async () => team }))
    assert.equal(r.person.email ?? null, null, mv); assert.ok(!r.person.badEmails?.length)
  }
})
test('a worked-out address never replaces one that is known', async () => {
  let asked = 0; const colleagues = async () => { asked++; return team }
  const known = await run(deps({ colleagues })); assert.equal(known.person.email?.address, 'asha@acme.com')
  await run(deps({ colleagues, providers: fake({ ...bare, millionVerifier: async () => ({ credits: 1, value: { result: 'invalid', quality: 'bad' } }), zeroBounce: async () => ({ credits: 1, value: { status: 'invalid' } }) }), hubspot: async () => ({ hubspotId: '1', person: { firstName: 'Asha', lastName: 'Rao', emails: ['old@acme.com'] }, phones: [], doNotContact: null }) }))
  const unsure = await run(deps({ colleagues, providers: fake({ millionVerifier: async () => ({ credits: 1, value: { result: 'unknown', quality: '' } }), zeroBounce: async () => ({ credits: 1, value: { status: 'unknown' } }) }) }))
  assert.equal(unsure.person.email?.address, 'asha@acme.com'); assert.equal(asked, 0)
})
test('a worked-out address that is no longer good on a later check is given up', async () => {
  const old = new Date(Date.now() - 200 * 864e5).toISOString()
  const held: Person = { id: 'k', detailsAt: new Date().toISOString(), firstName: 'Asha', lastName: 'Rao', jobTitle: 'CTO', linkedinUrl: 'https://www.linkedin.com/in/asha-rao', company: { name: 'Acme', domain: 'acme.com' }, email: { address: 'asha.rao@acme.com', status: 'good', source: 'email finder', checkedAt: old }, phones: [] }
  const r = await run(deps({ records: async () => held, colleagues: async () => team, providers: fake({ ...bare, millionVerifier: async () => ({ credits: 1, value: { result: 'catch_all', quality: '' } }), zeroBounce: async () => ({ credits: 1, value: { status: 'catch-all' } }) }) }))
  assert.equal(r.person.email ?? null, null); assert.deepEqual(r.person.badEmails, ['asha.rao@acme.com'])
})
test('a worked-out address that belongs to someone else is never used, whether we or HubSpot know them', async () => {
  let checks = 0; const providers = fake({ ...bare, millionVerifier: async () => { checks++; return { credits: 1, value: { result: 'ok', quality: 'good' } } } })
  const ours = await run(deps({ providers, colleagues: async () => team, taken: async () => true }))
  assert.equal(ours.person.email ?? null, null)
  const theirs = await run(deps({ providers, colleagues: async () => team, hubspot: async q => q.email && !q.linkedinUrl ? { hubspotId: '9', person: { firstName: 'Anil', lastName: 'Rao', emails: [q.email] }, phones: [], doNotContact: null } : null }))
  assert.equal(theirs.person.email ?? null, null); assert.equal(checks, 0)
})
test('a colleague with a similar name keeps their address: Mohsin Khan is not Mohammed Khan', async () => {
  const team = [['Omar', 'Said'], ['Lena', 'Vogt'], ['Ivan', 'Petrov']].map(([firstName, lastName]) => ({ firstName, lastName, email: `${firstName[0]}${lastName}@acme.com`.toLowerCase(), status: 'good' }))
  const providers = fake({ apolloMatch: async () => ({ credits: 1, value: { firstName: 'Mohammed', lastName: 'Khan', jobTitle: 'CTO', linkedinUrl: 'https://linkedin.com/in/mohammed-khan', company: { name: 'Acme', domain: 'acme.com' }, emails: [] } }) })
  const held = (person: Record<string, unknown> | null) => enrich({ linkedinUrl: 'https://www.linkedin.com/in/mohammed-khan' }, {}, deps({ providers, colleagues: async () => team, hubspot: async q => person && q.email && !q.linkedinUrl ? { hubspotId: '9', person: { emails: [q.email], ...person }, phones: [], doNotContact: null } : null })) as Promise<EnrichResult>
  assert.equal((await held(null)).person.email?.address, 'mkhan@acme.com')
  for (const p of [{ firstName: 'Mohsin', lastName: 'Khan' }, {}, { lastName: 'Khan' }, { firstName: 'Mohammed', lastName: 'Khan', linkedinUrl: 'https://www.linkedin.com/in/another-khan' }]) assert.equal((await held(p)).person.email ?? null, null, JSON.stringify(p))
  assert.equal((await held({ firstName: 'Mohammed', lastName: 'Khan' })).person.email?.address, 'mkhan@acme.com')
})
test('someone found by Apollo id is looked up in HubSpot by their link before an address is worked out', async () => {
  const seen: string[] = [], hit = (doNotContact: string | null) => async (q: { linkedinUrl?: string | null }) => q.linkedinUrl ? { hubspotId: '9', person: { firstName: 'Asha', lastName: 'Rao', emails: ['a.rao@group.com'] }, phones: [], doNotContact } : null
  const providers = fake({ ...bare, millionVerifier: async (e: string) => { seen.push(e); return { credits: 1, value: { result: 'ok', quality: 'good' } } } }), input = { apolloId: 'a'.repeat(24) }
  const r = await enrich(input, {}, deps({ providers, colleagues: async () => team, hubspot: hit(null) as never })) as EnrichResult
  assert.equal(r.person.email?.address, 'a.rao@group.com'); assert.deepEqual(seen, ['a.rao@group.com'])
  const stop = await enrich(input, {}, deps({ providers, colleagues: async () => team, hubspot: hit('Unsubscribed') as never })) as EnrichResult
  assert.equal(stop.blocked, 'Unsubscribed'); assert.equal(seen.length, 1)
})
test('nothing is worked out when a provider did not answer', async () => {
  const r = await run(deps({ providers: fake({ ...bare, lushaEmail: async () => { throw new OutOfCredits('Lusha') } }), colleagues: async () => team }))
  assert.equal(r.person.email ?? null, null); assert.ok(!r.notes.some(n => /worked out/.test(n)))
})
test('in a job, a checker without credits costs only the suggestion, not the person', async () => {
  const out = async () => { throw new OutOfCredits('ZeroBounce') }
  const r = await enrich({ linkedinUrl: 'https://www.linkedin.com/in/asha-rao' }, { jobId: 'j' }, deps({ providers: fake({ ...bare, millionVerifier: out, zeroBounce: out }), colleagues: async () => team })) as EnrichResult
  assert.equal(r.person.jobTitle, 'CTO'); assert.equal(r.person.email ?? null, null); assert.ok(r.asked!.some(k => k.startsWith('apollo:email:')))
})

test('a shared-style address such as md@ is used; one saved without its reason is asked again; other "do not mail" stays refused', () => {
  const zb = (sub?: string) => ({ status: 'do_not_mail', ...(sub === undefined ? {} : { sub }) })
  assert.deepEqual([zb('role_based'), zb('role_based_catch_all'), zb('disposable'), zb('toxic'), zb()].map(z => verdict(null, z)), ['good', 'risky', 'invalid', 'invalid', 'invalid'])
  assert.deepEqual([zbReusable(zb(), 1), zbReusable(zb(''), 1e12), zbReusable({ status: 'valid' }, 1e12), zbReusable({ status: 'unknown' }, 864e5 + 1)], [false, true, true, false])
})

test('details from the field mapping: a new employer drops the old department, the same employer keeps it', async () => {
  const old = new Date(Date.now() - 200 * 864e5).toISOString()
  const held = (company: { name: string; domain: string }): Person => ({ id: 'c1', firstName: 'Asha', lastName: 'Rao', jobTitle: 'Head', linkedinUrl: 'https://www.linkedin.com/in/asha-rao', company: { ...company, kept: { founded: '1990' } }, kept: { department: 'Finance', state: 'Goa' }, detailsAt: old, email: { address: 'asha@old.com', status: 'good', source: 'x', checkedAt: old }, phones: [] })
  const same = await run(deps({ records: async () => held({ name: 'Acme', domain: 'acme.com' }) }))
  assert.deepEqual(same.person.kept, { department: 'Finance', state: 'Goa' }); assert.deepEqual(same.person.company!.kept, { founded: '1990' })
  const moved = await run(deps({ records: async () => held({ name: 'Other Group', domain: 'other.com' }) }))
  assert.equal(moved.person.company!.name, 'Acme'); assert.deepEqual(moved.person.kept, { state: 'Goa' }); assert.equal(moved.person.company!.kept, undefined)
})
