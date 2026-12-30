import test from 'node:test'
import assert from 'node:assert/strict'
import { decide, estimateCredits, taskStatus, type Action, type Actor, type Context, type Decision, type RequestState } from './request-flow'
import { missing, relevantL2 } from './requirements'
import { listingFits } from './link-fixer'
import { isBlocked, findWebsite } from './website-finder'
import { findCategories } from './category-finder'
import { abilitiesOf } from './roles'

const who = (staffId: string, over: Partial<Actor> = {}): Actor => ({ staffId, drt: false, lead: false, admin: false, cover: false, ...over })
const REQ = who('req'), MEMBER = who('mem', { drt: true }), OTHER = who('oth', { drt: true }), LEAD = who('lead', { drt: true, lead: true }), BACKUP = who('bak', { drt: true, lead: true, cover: true }), ADMIN = who('adm', { drt: true, lead: true, cover: true, admin: true })
const ctx: Context = { people: 10, ready: 10, unsent: 10, failed: 0, running: false, used: 0, written: true, creditLimit: 5000, phonesNeedAdmin: false, exactList: false, mappingApproved: true, targetWaits: null }
const start: RequestState = { stage: 'submitted', side: null, approvals: {}, requesterId: 'req', assigneeId: 'mem', estimate: 100, wantsPhone: false }
const ok = (r: RequestState, a: Action, w: Actor, c: Partial<Context> = {}, note?: string) => { const d = decide(r, a, w, { ...ctx, ...c }, { note }); assert.ok(!('error' in d), 'error' in d ? `${a}: ${d.error}` : ''); return { ...r, stage: d.stage, side: d.side, approvals: d.approvals, effects: d.effects } as RequestState & { effects: Decision['effects'] } }
const no = (r: RequestState, a: Action, w: Actor, c: Partial<Context> = {}, note?: string) => assert.ok('error' in decide(r, a, w, { ...ctx, ...c }, { note }), `${a} should be refused`)

test('the whole path, each step by the right person only', () => {
  no(start, 'assign', MEMBER); let r = ok(start, 'assign', LEAD); assert.equal(r.stage, 'assigned')
  no(r, 'start', OTHER); no(r, 'start', REQ); r = ok(r, 'start', MEMBER); no(r, 'submit_list', MEMBER, { people: 0 })
  r = ok(r, 'submit_list', MEMBER); assert.equal(r.stage, 'list_approval'); assert.ok(r.effects.includes('tell_requester'))
  no(r, 'approve_list', MEMBER); no(r, 'approve_list', LEAD); no(r, 'send_back', REQ)
  const back = ok(r, 'send_back', REQ, {}, 'wrong country'); assert.equal(back.stage, 'building'); assert.equal(back.side, 'sent_back'); assert.equal(ok(back, 'submit_list', MEMBER).side, null)
  r = ok(r, 'approve_list', REQ); assert.equal(r.stage, 'enriching'); assert.deepEqual(r.effects, ['enrich'])
  r = { ...r, stage: 'drt_review' } as typeof r; no(r, 'finish_review', MEMBER, { running: true }); no(r, 'finish_review', MEMBER, { ready: 0 }); r = ok(r, 'finish_review', MEMBER); no(r, 'finish_review', MEMBER)
  r = { ...r, stage: 'final_approval' } as typeof r; no(r, 'approve_final', REQ, { mappingApproved: false }); no(r, 'approve_final', MEMBER)
  const again = ok(r, 'send_back', REQ, {}, 'check titles'); assert.equal(again.stage, 'drt_review'); ok(again, 'finish_review', MEMBER)
  r = ok(r, 'approve_final', REQ); assert.equal(r.stage, 'delivering'); no(r, 'finish_without', MEMBER, { running: true }); assert.equal(ok(r, 'finish_without', MEMBER).stage, 'delivered')
})

test('without a HubSpot target nothing goes to HubSpot, but the work before it can go on', () => {
  const w = { targetWaits: 'No target' }, base = { ...start, assigneeId: 'mem' }
  ok({ ...base, stage: 'building' }, 'submit_list', MEMBER, w); no({ ...base, stage: 'drt_review' }, 'finish_review', MEMBER, w); no({ ...base, stage: 'final_approval' }, 'approve_final', REQ, w)
  no({ ...base, stage: 'delivering' }, 'retry_send', MEMBER, w); no({ ...base, stage: 'delivered' }, 'send_more', MEMBER, w); ok({ ...base, stage: 'delivered' }, 'undo', LEAD, w)
})

test('the backup manager approves for an absent requester, and the record says for whom', () => {
  const r = ok({ ...start, stage: 'list_approval' }, 'approve_list', BACKUP); assert.equal(r.approvals.list!.by, 'bak'); assert.equal(r.approvals.list!.for, 'req')
  const a = (roles: ('drt_lead' | 'admin')[], isBackup = false) => abilitiesOf({ staffId: 'x', active: true, internal: true, department: null, superAdmin: false, roles, isBackup })
  assert.equal(a(['drt_lead']).cover, false); assert.equal(a([], true).cover, true); assert.equal(a(['admin']).cover, true)
})

test('over the limit the lead must also approve, and low phone credits need an admin, in any order', () => {
  const big = { ...start, stage: 'list_approval' as const, estimate: 9000, wantsPhone: true }, c = { phonesNeedAdmin: true }
  let r = ok(big, 'approve_list', REQ, c); assert.equal(r.stage, 'list_approval'); assert.deepEqual(r.effects, ['tell_lead', 'tell_admin'])
  no(r, 'approve_cost', MEMBER, c); r = ok(r, 'approve_cost', LEAD, c); assert.equal(r.stage, 'list_approval'); no(r, 'approve_phones', LEAD, c)
  assert.equal(ok(r, 'approve_phones', ADMIN, c).stage, 'enriching')
  assert.equal(ok(ok(ok(big, 'approve_phones', ADMIN, c), 'approve_cost', LEAD, c), 'approve_list', REQ, c).stage, 'enriching')
})

test('the exact list from the requester skips approval, unless it is over the limit', () => {
  const b = { ...start, stage: 'building' as const }
  assert.equal(ok(b, 'submit_list', MEMBER, { exactList: true }).stage, 'enriching'); assert.equal(ok({ ...b, estimate: 6000 }, 'submit_list', MEMBER, { exactList: true }).stage, 'list_approval')
})

test('hold and cancel need a reason, stop the work, and a cancelled request stays cancelled', () => {
  const e = { ...start, stage: 'enriching' as const }
  no(e, 'hold', REQ); const h = ok(e, 'hold', REQ, {}, 'budget'); assert.deepEqual(h.effects, ['pause_jobs']); no(h, 'finish_review', LEAD); assert.deepEqual(ok(h, 'resume', MEMBER).effects, ['resume_job'])
  no(e, 'cancel', REQ); const x = ok(h, 'cancel', REQ, {}, 'not needed'); assert.equal(x.stage, 'enriching'); no(x, 'resume', LEAD); no(x, 'assign', LEAD)
  assert.equal(taskStatus('enriching', 'cancelled'), 'Completed'); assert.equal(taskStatus('assigned', null), 'Not-Started'); assert.equal(taskStatus('final_approval', null), 'In-Progress')
})

test('a contact needs every required field, a real LinkedIn link and a category', () => {
  const p = { firstName: 'A', lastName: 'B', jobTitle: 'CTO', country: 'India', linkedinUrl: 'https://www.linkedin.com/in/a-b', company: { name: 'Acme', domain: 'acme.com' }, email: { address: 'a@acme.com', status: 'risky' as const, source: 'x', checkedAt: null }, phones: [] }
  assert.deepEqual(missing(p, ['Banks']), []); assert.deepEqual(missing(p, []), ['category']); assert.deepEqual(missing(p, [], true), ['category_check'])
  assert.deepEqual(missing({ ...p, country: null, linkedinUrl: 'https://www.linkedin.com/in/ACwAAAbCdEfGhIjKlMnOpQrStUvWxYz0123456789', company: { name: 'Acme' }, email: { ...p.email, status: 'unknown' } }, ['Banks']), ['email_unknown', 'website', 'country', 'linkedin'])
  assert.deepEqual(relevantL2(['Banks', 'Insurance'], ['Banks']), ['Banks']); assert.deepEqual(relevantL2(['Banks'], ['Retail']), ['Banks']); assert.equal(estimateCredits(1000, true), 7300)
})

test('a search listing must show both the name and the employer', () => {
  assert.ok(listingFits({ title: 'Asha Rao - Director at Acme Bank | LinkedIn', snippet: '' }, 'Asha', 'Rao', 'Acme Bank Ltd'))
  assert.ok(!listingFits({ title: 'Asha Rao - Founder', snippet: 'People also viewed: staff of Acme' }, 'Asha', 'Rao', 'Acme Bank'))
  assert.ok(!listingFits({ title: 'Asha Raofi - Acme Bank', snippet: '' }, 'Asha', 'Rao', 'Acme Bank'))
})

test('an unverified website is "Not found", and directories are never offered', async () => {
  for (const d of ['in.linkedin.com', 'www.zoominfo.com', 'glassdoor.co.in', 'finance.yahoo.com', 'google.com']) assert.ok(isBlocked(d), d)
  for (const d of ['netflix.com', 'samsung.com', 'relax.com']) assert.ok(!isBlocked(d), d)
  const hit = (link: string) => ({ link, title: 't', snippet: 's', date: null }), asked: string[] = []
  const deps = { page: async () => 'text', search: async () => [hit('https://zoominfo.com/c/acme'), hit('https://other.com')], ask: (async (label: string, _r: string, m: string) => { if (label === 'website names') return { names: [], domains: ['guess.com'] }; asked.push(m); return { official: m.includes('Website: right.com'), confidence: 'high', reason: 'no' } }) as never }
  assert.equal((await findWebsite('Acme', 'India', deps)).domain, null); assert.equal(asked.length, 2)
  assert.equal((await findWebsite('Acme', 'India', { ...deps, search: async () => [hit('https://right.com/about')] })).domain, 'right.com')
  await assert.rejects(findWebsite('Acme', 'India', { ...deps, ask: (async () => { throw new Error('AI is down') }) as never }))
})

test('categories come only from the list, and a guess is marked as one', async () => {
  const list = [{ l1: 'Banking', l2: 'Banks' }], ask = (confidence: string, categories = ['banks', 'Invented']) => (async () => ({ categories, confidence, why: '' })) as never, page = async () => 'We are a bank'
  assert.deepEqual((await findCategories({ name: 'A', domain: 'a.com' }, list, { page, ask: ask('high') })), { l2: ['Banks'], sure: true, page: 'https://a.com', why: '' })
  assert.equal((await findCategories({ name: 'A', domain: 'a.com' }, list, { page, ask: ask('low') })).sure, false); assert.equal((await findCategories({ name: 'A', domain: null }, list, { page, ask: ask('high') })).sure, false)
})

test('once the approved credits are used, only the lead can let it go on, and cancelling still leaves a way to undo', () => {
  const r = { stage: 'enriching', side: null, approvals: {}, requesterId: 'req', assigneeId: 'drt', estimate: 100, wantsPhone: false } as const
  const c = { people: 0, ready: 1, unsent: 1, failed: 0, running: true, creditLimit: 5000, used: 5000, written: true, phonesNeedAdmin: false, exactList: false, mappingApproved: true, targetWaits: null }
  const drt = { staffId: 'drt', drt: true, lead: false, admin: false, cover: false }, lead = { ...drt, staffId: 'lead', lead: true }
  assert.match((decide(r, 'resume_job', drt, c) as { error: string }).error, /Only the DRT lead/)
  const go = decide(r, 'resume_job', lead, c); assert.ok(!('error' in go)); assert.equal(go.approvals.cost?.upTo, 10_000)
  assert.ok(!('error' in decide({ ...r, approvals: go.approvals }, 'resume_job', drt, c)))
  const off = { ...r, stage: 'delivering', side: 'cancelled' } as const
  assert.ok(!('error' in decide(off, 'undo', lead, { ...c, running: false }))); assert.ok('error' in decide(off, 'undo', drt, { ...c, running: false })); assert.ok('error' in decide(off, 'undo', lead, { ...c, running: false, written: false }))
})
