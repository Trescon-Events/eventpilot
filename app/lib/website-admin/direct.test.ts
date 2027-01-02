import { test } from 'node:test'
import assert from 'node:assert/strict'
import { NextRequest } from 'next/server'
import { POST as banner } from '@/app/api/events/website-admin/site-banner/route'
import { POST as seo } from '@/app/api/events/website-admin/seo-editor/route'
import { GET as readTracking, POST as tracking } from '@/app/api/events/website-admin/tracking/route'
import { encodeSession } from '@/app/lib/access/session'
import { isPolicyPath } from './seo-overrides'
import { seoChanges, shortList } from './setting-changes'
import { knownTools } from './setup-store'
import { asSwitch } from './site-setup'
import { fakeSupabase } from './testing/fake-supabase'

/* Who may put a setting live, asked at the real routes: what the screen offers must not matter. */
process.env.SESSION_SECRET = 'unit-test'
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`, SHOW = id(1), DFS = id(2), LOHITH = id(11), FOUZAN = id(12), EDITOR = id(13), ADMIN = id(15), STRANGER = id(14)
const EMPTY = { pages: {}, redirects: [] as { from: string; to: string; code: number }[], organization: null, featured: {}, banners: [] as unknown[] }, go = (from: string, to: string) => ({ from, to, code: 301 })
const GTM = { type: 'gtm', id: 'GTM-TEST1', label: 'Google Tag Manager', consent: 'necessary' }, GA = { type: 'ga4', id: 'G-AAAAAAAAAA', label: 'Google Analytics', consent: 'analytics' }
type V = { id: string; event_id: string; kind: string; status: string; snapshot: unknown; created_by: string; approved_by?: string }
function world() {
  const version = (n: number, event_id: string, kind: string, snapshot: unknown) => ({ id: id(n), event_id, kind, snapshot, status: 'published', note: null, created_by: FOUZAN, restored_from: null, created_at: '2026-12-01T00:00:00.000Z', published_at: '2026-12-01T00:00:00.000Z' })
  const f = fakeSupabase({
    events: [], event_sites: [[SHOW, 'https://worldaishow.com/philippines/'], [DFS, 'https://dubaifintechsummit.com/']].map(([event_id, live_url], n) => ({ id: `s${n}`, event_id, live_url, commissioning_state: 'commissioned', current_event_id: null })),
    staff_members: [[LOHITH, 'Lohith'], [FOUZAN, 'Fouzan'], [EDITOR, 'Editor'], [ADMIN, 'Madhu'], [STRANGER, 'Stranger']].map(([x, name]) => ({ id: x, name, email: `${name}@example.test`, access_enabled: true, job_level: null })),
    module_access: [{ staff_id: EDITOR, module_key: 'website-admin', tier: 'user' }], website_admin_approvers: [SHOW, DFS].flatMap(event_id => [LOHITH, FOUZAN].map(staff_id => ({ id: `${event_id}${staff_id}`, event_id, staff_id }))),
    website_versions: [version(21, SHOW, 'tracking', { tags: [GTM] }), version(22, SHOW, 'site_banner', { on: true }), version(23, SHOW, 'seo', { ...EMPTY, redirects: [go('/philippines/privacy-policy/', '/philippines/legal/')] }), version(24, DFS, 'seo', EMPTY)], website_admin_audit: [], website_content_state: [],
  })
  f.web = u => (u.host === 'worldaishow.com' ? { status: ['/philippines/', '/philippines/legal/'].includes(u.pathname) ? 200 : 404 } : null); return f
}
type Route = (r: NextRequest) => Promise<Response>
const ask = async (route: Route, who: string, body: object) => { const r = await route(new NextRequest('http://localhost/x', { method: 'POST', headers: { cookie: `tcs_session=${encodeSession({ sid: who, adm: who === ADMIN })}` }, body: JSON.stringify(body) })); return { status: r.status, data: await r.json() as { error?: string; pending?: boolean; message?: string; moved?: boolean; waiting?: boolean; changes?: string[] } } }
const of = (f: ReturnType<typeof world>, event: string, kind: string, status: string) => (f.db.website_versions as unknown as V[]).filter(v => v.event_id === event && v.kind === kind && v.status === status)
const list = { event_id: SHOW, action: 'submit', base: id(21), register: { tags: [GTM, GA] } }, off = { event_id: SHOW, action: 'submit', base: id(22), on: false }
const policy = go('/philippines/privacy-policy/', '/philippines/legal/'), route = (redirects: unknown[], x: object = {}) => ({ event_id: SHOW, action: 'submit', base: id(23), settings: { ...EMPTY, redirects }, ...x })

test('approvers and administrators put each setting live in one step, written to the activity log', async () => {
  for (const who of [LOHITH, ADMIN]) for (const [post, body, kind] of [[tracking, list, 'tracking'], [banner, off, 'site_banner'], [seo, route([policy, go('/philippines/old/', '/philippines/')]), 'seo']] as const) {
    const f = world(), r = await ask(post, who, { ...body, live: true }); assert.equal(r.status, 200, r.data.error)
    assert.equal(of(f, SHOW, kind, 'pending').length, 0); const live = of(f, SHOW, kind, 'published'); assert.equal(live.length, 1); assert.equal(live[0].created_by, who); assert.equal(live[0].approved_by, who); assert.equal(of(f, SHOW, kind, 'superseded').length, 1, 'the earlier one can be restored')
    assert.ok(f.db.website_admin_audit.some(a => /publish_started$/.test(String(a.action)))); assert.ok(f.db.website_admin_audit.some(a => /_published$/.test(String(a.action))))
  }
})
test('an editor cannot put it live by asking for it; without that it waits for an approver', async () => {
  for (const [post, body, kind] of [[tracking, list, 'tracking'], [banner, off, 'site_banner'], [seo, route([policy, go('/philippines/old/', '/philippines/')]), 'seo']] as const) {
    const f = world(), r = await ask(post, EDITOR, { ...body, live: true }); assert.equal(r.status, 403); assert.equal(f.db.website_versions.length, 4, 'nothing is saved')
    const s = await ask(post, EDITOR, body); assert.equal(s.status, 200, s.data.error); assert.equal(s.data.pending, true); assert.equal(of(f, SHOW, kind, 'pending').length, 1); assert.notEqual(of(f, SHOW, kind, 'published')[0].created_by, EDITOR)
    const v = of(f, SHOW, kind, 'pending')[0].id; assert.equal((await ask(post, EDITOR, { event_id: SHOW, action: 'publish', version_id: v })).status, 403); assert.equal((await ask(post, STRANGER, body)).status, 403)
    assert.equal((await ask(post, LOHITH, { event_id: SHOW, action: 'publish', version_id: v })).status, 200); assert.equal(of(f, SHOW, kind, 'published')[0].created_by, EDITOR)
  }
  const f = world(); f.db.website_admin_approvers = []; assert.equal((await ask(tracking, LOHITH, { ...list, live: true })).status, 403, 'somebody who is no longer an approver'); assert.equal(f.db.website_versions.length, 4)
})
test('a change of a colleague that waits is never passed over, and what went live meanwhile is never overwritten', async () => {
  for (const [post, body, kind] of [[tracking, list, 'tracking'], [banner, off, 'site_banner'], [seo, route([policy, go('/philippines/old/', '/philippines/')]), 'seo']] as const) {
    const f = world(); await ask(post, EDITOR, body); const r = await ask(post, LOHITH, { ...body, live: true }); assert.equal(r.status, 409); assert.equal(r.data.waiting, true); assert.match(r.data.error!, /Editor/); assert.equal(of(f, SHOW, kind, 'pending').length, 1)
    const g = world(); await ask(post, FOUZAN, { ...body, live: true }); const late = await ask(post, LOHITH, { ...body, live: true }); assert.equal(late.status, 409); assert.equal(late.data.moved, true); assert.match(late.data.error!, /Fouzan/); assert.equal(of(g, SHOW, kind, 'published')[0].created_by, FOUZAN)
    world(); assert.equal((await ask(post, LOHITH, { ...body, base: undefined, live: true })).status, 409, 'a page from before this version')
  }
})
test('two people save at the same moment: the other change stays, and nothing is left behind', async () => {
  const f = world(); let once = true; f.onCall((t, m) => { if (t !== 'website_admin_audit' && !(t === 'website_versions' && m === 'GET')) return; if (once && of(f, SHOW, 'tracking', 'pending').length) { once = false; f.db.website_versions.push({ id: id(99), event_id: SHOW, kind: 'tracking', snapshot: { tags: [GA] }, status: 'pending', note: null, created_by: FOUZAN, restored_from: null, created_at: new Date().toISOString() }) } })
  const r = await ask(tracking, LOHITH, { ...list, live: true }); assert.equal(r.status, 409); assert.equal(r.data.waiting, true); assert.deepEqual(of(f, SHOW, 'tracking', 'pending').map(v => v.id), [id(99)]); assert.equal(of(f, SHOW, 'tracking', 'published')[0].id, id(21))
})
test('without the activity log nothing goes live', async () => {
  const f = world(); f.fail('website_admin_audit'); const r = await ask(tracking, LOHITH, { ...list, live: true }); assert.equal(r.status, 500); assert.equal(of(f, SHOW, 'tracking', 'published')[0].id, id(21)); assert.equal(of(f, SHOW, 'tracking', 'pending').length, 0)
})
test('the wording of the banner and the policies cannot be changed on any of these ways', async () => {
  for (const extra of [{ text: 'We use cookies' }, { title: 'x' }, { policyUrl: '/x' }, { snapshot: { on: true, text: 'x' } }]) for (const who of [LOHITH, ADMIN]) { const f = world(); assert.equal((await ask(banner, who, { ...off, ...extra, live: true })).status, 400); assert.equal(f.db.website_versions.length, 4) }
  // A waiting row that carries a text, however it got there: only the switch is read from it, by the website too.
  const odd = world(); await ask(banner, EDITOR, off); const w = of(odd, SHOW, 'site_banner', 'pending')[0]; w.snapshot = { on: false, text: 'x' }; assert.equal((await ask(banner, LOHITH, { event_id: SHOW, action: 'publish', version_id: w.id })).status, 200); assert.deepEqual(asSwitch(of(odd, SHOW, 'site_banner', 'published')[0].snapshot), { on: false })
  // Removing, moving or adding the redirect of a policy address would show visitors another policy.
  for (const redirects of [[], [go('/philippines/privacy-policy/', '/philippines/')], [policy, go('/philippines/cookie-policy/', '/philippines/')]]) {
    for (const who of [LOHITH, EDITOR]) { const f = world(), r = await ask(seo, who, route(redirects, { live: who === LOHITH })); assert.equal(r.status, 403); assert.match(r.data.error!, /only an administrator/); assert.equal(f.db.website_versions.length, 4) }
    const f = world(); assert.equal((await ask(seo, ADMIN, route(redirects, { live: true }))).status, 200); assert.equal(of(f, SHOW, 'seo', 'published').length, 1)
    // Also not by putting an earlier version back, or by approving one that is already waiting.
    const g = world(), old = { id: id(50), event_id: SHOW, kind: 'seo', snapshot: { ...EMPTY, redirects }, status: 'superseded', note: null, created_by: FOUZAN, restored_from: null, created_at: '2026-11-01T00:00:00.000Z' }; g.db.website_versions.push(old)
    assert.equal((await ask(seo, LOHITH, { event_id: SHOW, action: 'restore', version_id: id(50), base: id(23), live: true })).status, 403); Object.assign(old, { status: 'pending', created_at: new Date().toISOString() }); assert.equal((await ask(seo, LOHITH, { event_id: SHOW, action: 'publish', version_id: id(50) })).status, 403); assert.equal(of(g, SHOW, 'seo', 'published')[0].id, id(23))
  }
  for (const p of ['/privacy-policy/', '/x/cookie-policy/', '/terms-and-conditions/', '/terms/', '/legal', '/policies/refund/', '/data-protection/', '/cookies.html', '/general-terms-conditions/', '/terms-conditions/', '/terms-of-use/', '/refund-policy/', '/refundpolicy/', '/refunds/', '/legal-terms/', '/legal-notice/', '/disclaimer/', '/dfs-disclaimer/', '/philippines/terms_and_conditions', '/event-terms/', '/gdpr/', '/imprint/', '/t-and-c/', '/consent-form/', '/Privacy/', '/kebijakan-privasi/', '/cancellation-policy/']) assert.ok(isPolicyPath(p), p)
  for (const p of ['/agenda/', '/ai-policy-forum/', '/legaltech/', '/legal-tech-panel/', '/what-ai-means-in-terms-of-jobs/', '/consenting-adults/', '/conditions-for-growth/', '/']) assert.ok(!isPolicyPath(p), p)
})
test('restoring: an approver in one step, an editor through an approver', async () => {
  const f = world(); await ask(tracking, LOHITH, { ...list, live: true }); const now = of(f, SHOW, 'tracking', 'published')[0].id, back = { event_id: SHOW, action: 'restore', version_id: id(21), base: now }
  assert.deepEqual((await ask(tracking, EDITOR, { ...back, action: 'compare' })).data.changes, ['No longer approve Google Analytics (G-AAAAAAAAAA)'])
  assert.equal((await ask(tracking, EDITOR, { ...back, live: true })).status, 403); assert.equal((await ask(tracking, EDITOR, back)).data.pending, true); const w = of(f, SHOW, 'tracking', 'pending')[0]; assert.equal((await ask(tracking, LOHITH, { ...back, live: true })).status, 409)
  await ask(tracking, LOHITH, { event_id: SHOW, action: 'reject', version_id: w.id }); assert.equal((await ask(tracking, LOHITH, { ...back, live: true })).status, 200); assert.deepEqual(of(f, SHOW, 'tracking', 'published')[0].snapshot, { tags: [GTM] })
})
test('the page names the change that waits, who sent it, and who decides', async () => {
  world(); await ask(tracking, EDITOR, list); const r = await readTracking(new NextRequest(`http://localhost/x?event_id=${SHOW}`, { headers: { cookie: `tcs_session=${encodeSession({ sid: EDITOR })}` } })), d = await r.json()
  assert.equal(d.canApprove, false); assert.deepEqual(d.approvers, ['Fouzan', 'Lohith']); assert.equal(d.pending.by, 'Editor'); assert.deepEqual(d.pending.changes, ['Approve Google Analytics (G-AAAAAAAAAA): analytics, after Accept']); assert.equal(d.liveId, id(21))
})
test('what changes is said in sentences, and a long list stays readable', () => {
  const after = { ...EMPTY, pages: { '/a/': { title: 'New' } }, redirects: [go('/old/', '/a/')] } as never
  assert.deepEqual(seoChanges(EMPTY as never, after), ['Title of /a/: “New”', 'Visitors of /old/ are sent to /a/']); assert.deepEqual(seoChanges(after, EMPTY as never), ['Title of /a/: back to the website’s own', 'Visitors of /old/ are no longer sent to /a/']); assert.deepEqual(seoChanges(after, after), [])
  assert.deepEqual(shortList(['1', '2', '3', '4'], 3), ['1', '2', 'And 2 more changes'])
})
test('a tool somebody has to remove is quiet only until the first check after the setup; when it comes back, it is reported', () => {
  const full = { since: '2027-01-02T10:00:00Z', planned: ['meta|1'] }, has = (p: Parameters<typeof knownTools>[0], f: Parameters<typeof knownTools>[1] = full) => knownTools(p, f).has('meta|1')
  assert.ok(has(null)); assert.ok(has({ keys: [], at: '2027-01-01T03:00:00Z' })); assert.ok(has({ keys: ['meta|1'], at: '2027-01-03T03:00:00Z' }), 'still there, already known'); assert.ok(!has({ keys: [], at: '2027-01-04T03:00:00Z' }), 'gone once, then back'); assert.ok(!has(null, null))
})
