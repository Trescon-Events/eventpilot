import { test } from 'node:test'
import assert from 'node:assert/strict'
import { fakeSupabase } from './testing/fake-supabase'
import { canApprove, canManageAccess } from './access'
import { approvesAny, handOver, removeApprover } from './access-store'
import { checkAccess } from '@/app/lib/registry/access'
import { getModuleRegistry } from '@/app/lib/registry/modules'

const row = (event_id: string, staff_id: string) => ({ event_id, staff_id }), start = (a: [string, string][], r: [string, string][] = []) => fakeSupabase({ website_admin_approvers: a.map(x => row(...x)), website_admin_recipients: r.map(x => row(...x)), module_access: [], staff_members: ['a', 'b', 'c', 'd', 'x'].map(id => ({ id, access_enabled: true, job_level: null })) })
const who = (f: ReturnType<typeof start>, t = 'website_admin_approvers') => f.db[t].map(r => `${r.event_id}:${r.staff_id}`).sort()

test('approvers may approve and change access; people who only have the module may not', () => {
  for (const r of ['admin', 'approver'] as const) { assert.ok(canApprove(r)); assert.ok(canManageAccess(r)) }
  for (const r of ['editor', null] as const) { assert.ok(!canApprove(r)); assert.ok(!canManageAccess(r)) }
})
test('the last approver cannot be removed', async () => {
  const f = start([['s1', 'a']]), r = await removeApprover('s1', 'a'); assert.ok('error' in r && r.status === 409); assert.deepEqual(who(f), ['s1:a'])
})
test('one of two approvers can be removed; somebody who is none is not an error', async () => {
  const f = start([['s1', 'a'], ['s1', 'b']]); assert.deepEqual(await removeApprover('s1', 'a'), { ok: true }); assert.deepEqual(await removeApprover('s1', 'z'), { ok: true }); assert.deepEqual(who(f), ['s1:b'])
})
test('two people removing each other at the same moment: one of them stays', async () => {
  const f = start([['s1', 'a'], ['s1', 'b']]); let once = true
  f.onCall((t, m) => { if (m === 'DELETE' && once) { once = false; f.db.website_admin_approvers = f.db.website_admin_approvers.filter(r => r.staff_id !== 'b') } })
  assert.ok('error' in await removeApprover('s1', 'a')); assert.deepEqual(who(f), ['s1:a'])
})
test('handing over moves every website, also where the new person already is an approver', async () => {
  const f = start([['s1', 'a'], ['s2', 'a'], ['s2', 'b'], ['s3', 'c']], [['s1', 'a']])
  assert.deepEqual(await handOver('a', 'b'), { websites: ['s1', 's2'] }); assert.deepEqual(who(f), ['s1:b', 's2:b', 's3:c']); assert.deepEqual(who(f, 'website_admin_recipients'), ['s1:b'])
})
test('a handover that fails at any write leaves no website without an approver, and can be repeated', async () => {
  for (const [table, nth] of [['website_admin_recipients', 1], ['website_admin_approvers', 1], ['website_admin_approvers', 2], ['website_admin_recipients', 2]] as const) {
    const f = start([['s1', 'a'], ['s2', 'a']], [['s1', 'a']]); f.fail(table, nth)
    assert.ok('error' in await handOver('a', 'b'), `${table} ${nth}`)
    for (const s of ['s1', 's2']) assert.ok(f.db.website_admin_approvers.some(r => r.event_id === s))
    await handOver('a', 'b'); assert.deepEqual(who(f), ['s1:b', 's2:b'], `${table} ${nth}`)
  }
})
test('handing over to oneself, or without any website, is refused', async () => { start([['s1', 'a']]); assert.ok('error' in await handOver('a', 'a')); assert.ok('error' in await handOver('x', 'b')) })

const leaves = (f: ReturnType<typeof start>, id: string) => { f.db.staff_members.find(p => p.id === id)!.access_enabled = false }
test('somebody who can no longer use EventPilot does not count as an approver', async () => {
  const f = start([['s1', 'a'], ['s1', 'b']]); leaves(f, 'b'); const r = await removeApprover('s1', 'a'); assert.ok('error' in r && r.status === 409); assert.deepEqual(who(f), ['s1:a', 's1:b'])
  assert.deepEqual(await removeApprover('s1', 'b'), { ok: true }); assert.deepEqual(who(f), ['s1:a']); assert.ok('error' in await handOver('a', 'b')); assert.deepEqual(who(f), ['s1:a'])
})
test('the new person is removed while the handover runs: the role goes back', async () => {
  const f = start([['s1', 'a'], ['s2', 'a'], ['s2', 'c']]); let once = true
  f.onCall((t, m) => { if (t === 'website_admin_approvers' && m === 'DELETE' && once) { once = false; f.db.website_admin_approvers = f.db.website_admin_approvers.filter(r => r.staff_id !== 'b') } })
  assert.ok('error' in await handOver('a', 'b')); assert.deepEqual(who(f), ['s1:a', 's2:c'])
})
test('the Websites menu: for approvers and editors, as long as they have a role, and nothing else opens', async () => {
  const f = start([['s1', 'a'], ['s1', 'b']]); f.db.module_access.push({ staff_id: 'c', module_key: 'website-admin', tier: 'user' })
  const mods = getModuleRegistry(), site = mods.filter(m => m.access.kind === 'tool_grant' && m.access.orWebsiteApprover), sees = async (sid: string) => (await Promise.all(mods.map(async m => ((await checkAccess(m.access, { sid }, { moduleKey: m.key })) ? m.key : '')))).filter(Boolean)
  assert.deepEqual(site.map(m => m.key).sort(), ['website-setup', 'website-tool', 'website-workspace', 'websites', 'websites-all', 'websites-post-event'])
  const nobody = await sees('d'); assert.ok(!nobody.includes('websites')); for (const sid of ['a', 'c']) assert.deepEqual((await sees(sid)).filter(k => !nobody.includes(k)).sort(), site.map(m => m.key).sort(), sid)
  await removeApprover('s1', 'a'); assert.deepEqual(await sees('a'), nobody); leaves(f, 'b'); assert.equal(await approvesAny('b'), false)
  assert.equal(await checkAccess(site[0].access, { sid: 'b', vt: true }, { moduleKey: 'websites' }), false)
})
