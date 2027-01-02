import { test } from 'node:test'
import assert from 'node:assert/strict'
import { fakeSupabase } from './testing/fake-supabase'
import { liveVersion, markPublished, publishSetting, sameJson, SETUP_NOTE } from './versions'
import { isStale, mergeSeo } from './seo-merge'
import { EMPTY_OVERRIDES, type SeoOverrides } from './seo-overrides'

const E = 'site-1', K = 'seo', old = { id: 'old', event_id: E, kind: K, snapshot: { a: 1 }, status: 'published', published_at: '2026-12-01T00:00:00.000Z', created_at: '2026-12-01T00:00:00.000Z', created_by: 'x', note: null }
const pending = (id: string, snapshot: unknown, note: string | null = null) => ({ id, event_id: E, kind: K, snapshot, status: 'pending', note, created_by: 'somebody', created_at: '2026-12-30T00:00:00.000Z', published_at: null })
const start = (...rows: object[]) => fakeSupabase({ website_versions: rows.map(r => ({ ...r })) }), status = (f: ReturnType<typeof start>) => Object.fromEntries(f.db.website_versions.map(r => [r.id, r.status]))
const publish = (snapshot: unknown, audit = async () => true) => publishSetting({ eventId: E, kind: K, snapshot, sid: 'me', audit })

test('publishing: the new version is live and the old one is set aside', async () => {
  const f = start(old, pending('new', { a: 2 })); assert.equal(await markPublished('new', 'me'), true)
  assert.deepEqual(status(f), { old: 'superseded', new: 'published' })
})
test('publishing: the first write fails, so the old version stays live', async () => {
  const f = start(old, pending('new', { a: 2 })); f.fail('website_versions', 1)
  assert.equal(await markPublished('new', 'me'), false); assert.equal((await liveVersion(E, K))?.id, 'old')
})
test('publishing: the second write fails, and the new version is the one that counts', async () => {
  const f = start(old, pending('new', { a: 2 })); f.fail('website_versions', 2)
  assert.equal(await markPublished('new', 'me'), true); assert.deepEqual(status(f), { old: 'published', new: 'published' }); assert.equal((await liveVersion(E, K))?.id, 'new')
})
test('publishing something that no longer exists is not a success', async () => { start(old); assert.equal(await markPublished('gone', 'me'), false); assert.equal((await liveVersion(E, K))?.id, 'old') })

test('setup: a retry after every possible failed write ends with exactly one live version and no leftovers', async () => {
  for (let nth = 1; nth <= 3; nth++) {
    const f = start(old); f.fail('website_versions', nth)
    await publish({ a: 2 }); const r = await publish({ a: 2 })
    assert.ok(r.state === 'done' || r.state === 'already', `write ${nth}: ${r.state}`)
    assert.deepEqual((await liveVersion(E, K))?.snapshot, { a: 2 }); assert.equal(f.db.website_versions.filter(v => v.status === 'pending').length, 0); assert.equal(f.db.website_versions.length, 2, 'no second copy')
  }
})
test('setup: what is already live is done, whatever the order of its fields', async () => {
  const f = start({ ...old, snapshot: { a: 1, b: { c: 1, d: 2 } } }); assert.equal((await publish({ b: { d: 2, c: 1 }, a: 1 })).state, 'already'); assert.deepEqual(f.log, [])
})
test('setup: somebody else’s waiting change stops it, and stays as it is', async () => {
  const f = start(old, pending('theirs', { a: 9 })), r = await publish({ a: 2 })
  assert.equal(r.state, 'blocked'); assert.ok(r.state === 'blocked' && r.id === 'theirs' && r.by === 'somebody'); assert.deepEqual(status(f), { old: 'published', theirs: 'pending' })
})
test('setup: an own earlier attempt with other choices is replaced', async () => {
  const f = start(old, pending('mine', { a: 9 }, SETUP_NOTE)); assert.equal((await publish({ a: 2 })).state, 'done'); assert.equal(status(f).mine, 'rejected')
})
test('setup: nothing goes live when the activity log cannot be written', async () => {
  const f = start(old); assert.equal((await publish({ a: 2 }, async () => false)).state, 'failed'); assert.equal((await liveVersion(E, K))?.id, 'old'); assert.equal(f.db.website_versions.filter(v => v.status === 'published').length, 1)
})
test('equal content', () => { assert.ok(sameJson({ a: undefined, b: [1, 2] }, { b: [1, 2] })); assert.ok(!sameJson([1, 2], [2, 1])); assert.ok(!sameJson({}, [])); assert.ok(!sameJson(null, {})) })

const live: SeoOverrides = { ...EMPTY_OVERRIDES, pages: { '/x/': { title: 'Old', description: 'Kept' }, '/y/': { title: 'Y' } }, redirects: [{ from: '/a/', to: '/b/', code: 301 }] }
test('SEO: only the changed part is put on top of what is live', () => {
  const m = mergeSeo(live, { pages: { '/x/': { title: 'New' } }, event: true })
  assert.deepEqual(m.pages, { '/x/': { title: 'New', description: 'Kept' }, '/y/': { title: 'Y' } }); assert.deepEqual(m.redirects, live.redirects); assert.equal(m.event, true); assert.equal(live.pages['/x/'].title, 'Old')
})
test('SEO: redirects never form a chain or a loop', () => {
  assert.deepEqual(mergeSeo(live, { redirects: [{ from: '/b/', to: '/c/', code: 301 }] }).redirects.map(r => [r.from, r.to]), [['/a/', '/c/'], ['/b/', '/c/']])
  assert.deepEqual(mergeSeo(live, { redirects: [{ from: '/z/', to: '/a/', code: 301 }] }).redirects.at(-1)?.to, '/b/')
  assert.deepEqual(mergeSeo(live, { redirects: [{ from: '/b/', to: '/a/', code: 301 }] }).redirects, live.redirects)
})
test('SEO: a change made before something else went live is out of date', () => { assert.ok(isStale('2026-12-01', '2026-12-02')); assert.ok(!isStale('2026-12-02', '2026-12-01')); assert.ok(!isStale('2026-12-02', null)) })
