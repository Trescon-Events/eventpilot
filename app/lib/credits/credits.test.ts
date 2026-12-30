import { test } from 'node:test'
import assert from 'node:assert/strict'
import { decide, forecast, type Account, type AlertState, type Balance } from './forecast'
import { CannotRead, TOOLS, toolById } from './tools'
import { firecrawlCrawlStatus, firecrawlScrape, serper } from './metered'

const NOW = Date.parse('2027-01-20T06:00:00Z'), zb = toolById('zerobounce')!, audo = toolById('audo')!, gemini = toolById('gemini')!
const back = (days: number) => new Date(NOW - days * 864e5).toISOString()
const row = (daysAgo: number, amount: number, over: Partial<Balance> = {}): Balance => ({ day: back(daysAgo).slice(0, 10), amount, total: null, cycleStart: null, cycleEnd: null, byHand: false, readAt: back(daysAgo), ...over })
const account = (over: Partial<Account> = {}): Account => ({ renewsOn: null, lowDays: 14, urgentDays: 3, lowLeft: null, lowUsedPct: null, urgentUsedPct: null, lastOkAt: back(0), createdAt: back(90), alerts: {}, ...over })
const kinds = (a: Account, rows: Balance[], tool = zb, now = NOW) => { const r = decide(tool, a, rows, now, true); return { kinds: r.alerts.map(x => x.kind), state: r.state } }

test('pace and run-out date come from the readings; a top-up is not use', () => {
  const f = forecast(zb, [row(10, 2000), row(5, 1500), row(4, 5500), row(0, 5000)], null, NOW)
  assert.equal(f.perDay, 100); assert.equal(f.daysLeft, 50); assert.equal(f.used, 1000)
  assert.equal(forecast(zb, [row(0, 5000)], null, NOW).perDay, null, 'one reading says nothing about the pace')
  assert.equal(forecast(zb, [], null, NOW).runsOut, null)
  assert.equal(forecast(gemini, [row(0, 80)], null, NOW).runsOut, null, 'money spent never runs out')
})
test('a tool that tells its cycle has a pace on the first day, and new credits due first are not a shortage', () => {
  const cyc = { total: 1000, cycleStart: back(20), cycleEnd: back(-10) }, f = forecast(zb, [row(0, 200, cyc)], null, NOW)
  assert.equal(f.perDay, 40); assert.equal(f.daysLeft, 5); assert.equal(f.renewsFirst, false)
  assert.deepEqual(kinds(account(), [row(0, 200, cyc)]).kinds, ['low'])
  assert.deepEqual(kinds(account(), [row(0, 200, { ...cyc, cycleEnd: back(-4) })]).kinds, [])
})
test('low: one warning, not repeated, not repeated by a slow week or a small refund, and again after a real top-up', () => {
  let a = account({ lowLeft: 5000 }), r = kinds(a, [row(1, 5100), row(0, 4900)])
  assert.deepEqual(r.kinds, ['low'])
  const next = (state: AlertState, rows: Balance[]) => { a = { ...a, alerts: state }; r = kinds(a, rows); return r.kinds }
  assert.deepEqual(next(r.state, [row(1, 5100), row(0, 4900)]), [])
  assert.deepEqual(next(r.state, [row(1, 4900), row(0, 4800)]), [])
  assert.deepEqual(next(r.state, [row(1, 4800), row(0, 4810)]), [], 'a refund of 10')
  a = { ...a, lowLeft: 4000 }; assert.deepEqual(next(r.state, [row(0, 4790)]), [], 'the level was lowered: still no second message')
  a = { ...a, lowLeft: 5000 }; assert.deepEqual(next(r.state, [row(0, 4780)]), [])
  assert.deepEqual(next(r.state, [row(0, 20000)]), []); assert.equal(r.state.low, undefined, 'the top-up re-arms it')
  assert.deepEqual(next(r.state, [row(0, 4900)]), ['low'])
})
test('urgent replaces low when both are due, follows an earlier low, and zero is urgent', () => {
  assert.deepEqual(kinds(account(), [row(10, 1200), row(0, 200)]).kinds, ['urgent'])
  const low = kinds(account(), [row(10, 2000), row(0, 1000)]); assert.deepEqual(low.kinds, ['low'])
  const urgent = kinds(account({ alerts: low.state }), [row(10, 1200), row(0, 200)]); assert.deepEqual(urgent.kinds, ['urgent'])
  assert.deepEqual(kinds(account({ alerts: urgent.state }), [row(10, 1200), row(0, 0)]).kinds, [], 'already told it is urgent')
  assert.deepEqual(kinds(account(), [row(0, 0)]).kinds, ['urgent'])
})
test('the Apollo levels in % used still work', () => {
  const a = account({ lowUsedPct: 70, urgentUsedPct: 90 }), at = (used: number) => [row(0, 100 - used, { total: 100 })]
  assert.deepEqual(kinds(a, at(69)).kinds, [])
  const first = kinds(a, at(70)); assert.deepEqual(first.kinds, ['low'])
  assert.deepEqual(kinds({ ...a, alerts: first.state }, at(89)).kinds, []); assert.deepEqual(kinds({ ...a, alerts: first.state }, at(90)).kinds, ['urgent'])
})
test('renewal, unreadable and the monthly reminder each go out once', () => {
  const a = account({ renewsOn: '2027-02-08' }), r = kinds(a, [row(0, 9000)])
  assert.deepEqual(r.kinds, ['renewal']); assert.deepEqual(kinds({ ...a, alerts: r.state }, [row(0, 9000)]).kinds, [])
  assert.deepEqual(kinds({ ...a, alerts: r.state, renewsOn: '2027-02-18' }, [row(0, 9000)]).kinds, ['renewal'], 'a new date is a new warning')
  assert.deepEqual(kinds(account({ renewsOn: '2027-03-30' }), [row(0, 9000)]).kinds, []); assert.deepEqual(kinds(account({ renewsOn: '2027-01-01' }), [row(0, 9000)]).kinds, [])
  const mute = account({ lastOkAt: back(3) }), u = kinds(mute, [row(3, 9000)])
  assert.deepEqual(u.kinds, ['unreadable']); assert.deepEqual(kinds({ ...mute, alerts: u.state }, [row(3, 9000)]).kinds, [])
  assert.equal(kinds({ ...mute, alerts: u.state, lastOkAt: back(0) }, [row(0, 9000)]).state.unreadable, undefined)
  assert.deepEqual(kinds(account({ lastOkAt: back(1) }), [row(1, 9000)]).kinds, [])
  assert.deepEqual(decide(toolById('millionverifier')!, account({ lastOkAt: null }), [], NOW, false).alerts, [], 'a tool without a key is not set up, which is no fault')
  const hand = account({ lastOkAt: null }), m = kinds(hand, [row(31, 50, { byHand: true })], audo)
  assert.deepEqual(m.kinds, ['reminder']); assert.deepEqual(kinds({ ...hand, alerts: m.state }, [row(31, 50)], audo, NOW + 5 * 864e5).kinds, [])
  assert.deepEqual(kinds({ ...hand, alerts: m.state }, [row(31, 50)], audo, NOW + 30 * 864e5).kinds, ['reminder'])
  assert.deepEqual(kinds(hand, [row(3, 50)], audo).kinds, []); assert.deepEqual(kinds(account({ lastOkAt: null, createdAt: back(2) }), [], audo).kinds, [], 'nobody is reminded on the first day')
})

const answer = (body: unknown, status = 200) => (async () => new Response(JSON.stringify(body), { status })) as unknown as typeof fetch
test('each tool: the real reply is read, and anything else is an error, never a zero', async () => {
  const real: Record<string, [unknown, number, number | null]> = {   // replies seen on 30 December 2026; MillionVerifier's from its documentation
    zerobounce: [{ Credits: '48154' }, 48154, null], millionverifier: [{ credits: 900 }, 900, null], apollo: [{ num_credits_remaining: 166665, effective_num_lead_credits: 180005 }, 166665, 180005],
    lusha: [{ usage: { credits: { total: 250034, used: 228575, remaining: 21459 } } }, 21459, 250034], firecrawl: [{ success: true, data: { remainingCredits: 85103, planCredits: 100000, billingPeriodEnd: '2027-01-08T09:11:01.000Z' } }, 85103, 100000],
    serper: [{ balance: 16377, rateLimit: 50 }, 16377, null], photoroom: [{ images: { available: 1000, subscription: 1000 }, plan: 'basic' }, 1000, 1000], cloudconvert: [{ data: { credits: 651 } }, 651, null], fal: [9.346, 9.346, null],
  }
  for (const t of TOOLS) {
    if (!t.read) { assert.ok(t.byHand, `${t.id} says why it is by hand`); continue }
    const [body, amount, total] = real[t.id], r = await t.read('k', answer(body))
    assert.equal(r.amount, amount, t.id); assert.equal(r.total ?? null, total, t.id)
    for (const wrong of [{}, { Credits: '-1', balance: null, error: 'x' }, [], null, 'text']) await assert.rejects(t.read('k', answer(wrong)), t.id === 'fal' || wrong !== null ? CannotRead : Error, `${t.id} ${JSON.stringify(wrong)}`)
    await assert.rejects(t.read('k', answer({}, 500)), CannotRead)
  }
})
test('a key never appears in a failure', async () => {
  const KEY = 'sk-very-secret-123', leaky = [async (u: string) => { throw new Error(`fetch failed ${u} ${KEY}`) }, async () => new Response(`bad key ${KEY}`, { status: 401 }), async () => new Response(`<html>${KEY}`, { status: 200 })] as unknown as (typeof fetch)[]
  for (const t of TOOLS) if (t.read) for (const http of leaky) await assert.rejects(t.read(KEY, http), (e: Error) => e instanceof CannotRead && !e.message.includes(KEY) && !e.message.includes('http'))
})
test('calls are counted by module with the credits the tool reports, and failures are not counted', async () => {
  process.env.SERPER_API_KEY = 'k'; process.env.FIRECRAWL_API_KEY = 'k'
  const seen: unknown[][] = [], tally = (...a: unknown[]) => { seen.push(a) }, before = globalThis.fetch
  try {
    globalThis.fetch = answer({ organic: [], credits: 2 }); await serper('Smart Data', 'search', { q: 'x' }, 1000, tally)
    globalThis.fetch = answer({ data: { markdown: 'x', metadata: { creditsUsed: 5 } } }); await firecrawlScrape('Knowledge Base', {}, 1000, tally)
    globalThis.fetch = answer({ data: {} }); await firecrawlScrape('Market Intelligence', {}, 1000, tally)
    globalThis.fetch = answer({}, 402); assert.equal((await firecrawlScrape('Smart Data', {}, 1000, tally)).status, 402)
    globalThis.fetch = answer({ status: 'scraping', creditsUsed: 3 }); await firecrawlCrawlStatus('Knowledge Base', '1', 1000, tally)
    globalThis.fetch = answer({ status: 'completed', creditsUsed: 7 }); await firecrawlCrawlStatus('Knowledge Base', '1', 1000, tally)
  } finally { globalThis.fetch = before }
  assert.deepEqual(seen, [['serper', 'Smart Data', 2], ['firecrawl', 'Knowledge Base', 5], ['firecrawl', 'Market Intelligence', 1], ['firecrawl', 'Knowledge Base', 7]])
})
