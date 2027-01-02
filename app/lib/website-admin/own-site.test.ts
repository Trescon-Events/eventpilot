import { test } from 'node:test'
import assert from 'node:assert/strict'
import { generateKeyPairSync } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { NextRequest } from 'next/server'
import { GET as lists, POST as health } from '@/app/api/events/website-admin/featured/route'
import { GET as read, POST as seo } from '@/app/api/events/website-admin/seo-editor/route'
import { encodeSession } from '@/app/lib/access/session'
import { DFS_SLOTS, readSlot, type FeaturedItem } from './featured-slots'
import { needsApproval, validateOverrides, type SeoOverrides } from './seo-overrides'
import { seoChanges } from './setting-changes'
import { fakeSupabase } from './testing/fake-supabase'

/* DFS and DFWS: websites with their own code. A copy of the real DFS menu and footer (2 Jan 2027), and a GitHub that keeps one file, can be edited by hand, and can fail in the ways the real one does. */
process.env.SESSION_SECRET = 'unit-test'
const HOME = readFileSync(new URL('./testing/dfs-home.html', import.meta.url), 'utf8'), O = 'https://dubaifintechsummit.com', slot = (x: string) => DFS_SLOTS.find(s => s.id === x)!
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`, DFS = id(1), DFWS = id(2), LOHITH = id(11), EDITOR = id(13), ADMIN = id(15)
const EMPTY: SeoOverrides = { pages: {}, redirects: [], organization: null, featured: {}, banners: [] }, go = (from: string, to: string) => ({ from, to, code: 301 as const })
const ABOUT: FeaturedItem[] = [{ path: '/about/', label: 'DFS' }, { path: '/blog/', label: 'News' }, { path: '/past-editions/', label: 'Past editions' }], ENQUIRE: FeaturedItem[] = [{ path: '/media-partner-application/', label: 'Media partnership' }, { path: '/general-enquiry/', label: 'Sponsorship' }], SPEAKERS = { path: '/speakers/', label: 'Speakers' }
const KEY = Buffer.from(generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({ type: 'pkcs1', format: 'pem' }) as string).toString('base64')
type V = { id: string; event_id: string; status: string; snapshot: SeoOverrides; created_at: string }
function world() {
  Object.assign(process.env, { GITHUB_APP_ID: '1', GITHUB_APP_INSTALLATION_ID: '1', GITHUB_APP_PRIVATE_KEY_B64: KEY })
  const f = fakeSupabase({
    events: [], event_sites: [[DFS, `${O}/`], [DFWS, 'https://dubaifamilywealthsummit.com/']].map(([event_id, live_url], n) => ({ id: `s${n}`, event_id, live_url, commissioning_state: 'commissioned', current_event_id: null })),
    staff_members: [[LOHITH, 'Lohith'], [EDITOR, 'Editor'], [ADMIN, 'Madhu']].map(([x, name]) => ({ id: x, name, email: `${name}@example.test`, access_enabled: true, job_level: null })), module_access: [{ staff_id: EDITOR, module_key: 'website-admin', tier: 'user' }],
    website_admin_approvers: [DFS, DFWS].map(event_id => ({ id: event_id, event_id, staff_id: LOHITH })), website_admin_audit: [], website_content_state: [],
    website_versions: [{ id: id(21), event_id: DFS, kind: 'seo', snapshot: EMPTY, status: 'published', note: null, created_by: LOHITH, restored_from: null, created_at: '2026-12-01T00:00:00.000Z', published_at: '2026-12-01T00:00:00.000Z' }],
  })
  const site = { home: HOME as string | null, dead: new Set<string>(), down: new Set<string>(), leads: {} as Record<string, string> }, hub = { file: JSON.stringify(EMPTY), sha: 1, puts: 0, mode: 'ok' as 'ok' | 'refuses' | 'takes it, then an error' | 'takes it, then silence' | 'silent' }
  f.web = u => (u.host !== 'dubaifintechsummit.com' ? null : u.pathname === '/' ? { status: site.home ? 200 : 503, body: site.home ?? '' } : { status: site.dead.has(u.pathname) ? 404 : site.down.has(u.pathname) ? 503 : 200 })
  const inner = globalThis.fetch, json = (status: number, x: unknown) => new Response(JSON.stringify(x), { status })
  globalThis.fetch = (async (i: RequestInfo | URL, n?: RequestInit) => {
    const u = new URL(String(i instanceof Request ? i.url : i)); if (site.leads[u.pathname]) return Object.defineProperty(new Response(''), 'url', { value: site.leads[u.pathname] })      // like fetch does after following a redirect
    if (u.host !== 'api.github.com') return inner(i as never, n)
    if (u.pathname.endsWith('/access_tokens')) return json(200, { token: 't' })
    if (hub.mode === 'silent') throw new Error('no answer')
    if (n?.method !== 'PUT') return json(200, { content: Buffer.from(hub.file).toString('base64'), sha: String(hub.sha) })
    if (hub.mode === 'refuses') return json(500, { message: 'down' })
    const b = JSON.parse(String(n.body)); if (b.sha !== String(hub.sha)) return json(409, { message: 'changed' })
    hub.file = Buffer.from(b.content, 'base64').toString(); hub.sha++; hub.puts++
    if (hub.mode === 'takes it, then an error') return json(502, { message: 'bad gateway' })
    if (hub.mode === 'takes it, then silence') { hub.mode = 'silent'; throw new Error('no answer') }
    return json(200, { commit: { sha: 'abcdef1234' } })
  }) as typeof fetch
  return { f, site, hub, at: (status: string, event = DFS) => (f.db.website_versions as unknown as V[]).filter(v => v.event_id === event && v.status === status) }
}
const ask = async (who: string, body: object) => { const r = await seo(new NextRequest('http://localhost/x', { method: 'POST', headers: { cookie: `tcs_session=${encodeSession({ sid: who, adm: who === ADMIN })}` }, body: JSON.stringify({ event_id: DFS, ...body }) })); return { status: r.status, data: await r.json() as { error: string; message: string; pending?: boolean; changes: string[]; notes: string[]; direct: boolean } } }
const get = async (route: (r: NextRequest) => Promise<Response>, who = LOHITH, event = DFS) => (await route(new NextRequest(`http://localhost/x?event_id=${event}`, { headers: { cookie: `tcs_session=${encodeSession({ sid: who })}` } }))).json()
const put = (x: Partial<SeoOverrides>, more: object = {}) => ({ action: 'submit', base: id(21), live: true, settings: { ...EMPTY, ...x }, ...more }), about = (links: FeaturedItem[]) => ({ featured: { 'footer-about': links } })

test('the lists of the real DFS home page are read completely', () => {
  assert.deepEqual(readSlot(HOME, slot('footer-about'), O), { ok: true, links: ABOUT }); assert.deepEqual(readSlot(HOME, slot('footer-enquire'), O), { ok: true, links: ENQUIRE })
  const eco = readSlot(HOME, slot('header-ecosystem'), O); assert.ok(eco.ok); assert.equal(eco.links.length, 8); assert.deepEqual(eco.links.at(-1), { url: 'https://fintechworldcup.com/', label: 'FinTech World Cup' }); assert.equal(eco.links[4].label, 'Roundtables & Workshops')
})
test('a list that is not found, found twice, empty, too long, or has a link EventPilot cannot keep is never taken for an empty list', () => {
  const s = slot('footer-about'), no = (html: string | null, why: RegExp) => { const r = readSlot(html, s, O); assert.ok(!r.ok); assert.match(r.why, why) }, ul = (inner: string) => `<p class="site-footer__title">About</p><ul>${inner}</ul>`
  no(null, /did not open/); no('<ul id="menu-footer-about-menu"><li><a href="/about/">DFS</a></li></ul>', /not found/); no(ul('<a href="/a/">A</a>').repeat(2), /more than once/); no(ul(''), /could not be read/); no(ul(Array.from({ length: 9 }, (_, n) => `<a href="/p${n}/">P${n}</a>`).join('')), /9 links/)
  for (const bad of ['<a href="#">Settings</a>', '<a href="/a/?x=1">A</a>', '<a href="http://x.test/">A</a>', '<a href="/a/"><img src="x"></a>', '<a>No address</a>']) no(ul(`<a href="/ok/">OK</a>${bad}`), /can’t be kept/)
})
test('blocker: nobody can save a list while the links of today cannot be read, whatever the screen offers', async () => {
  for (const home of [null, '<html><body>A new design</body></html>', HOME.replace('>About</p>', '>About us</p>')]) for (const who of [LOHITH, ADMIN, EDITOR]) {
    const { site, hub, f } = world(); site.home = home; const body = put(about([SPEAKERS]), { live: who !== EDITOR })
    for (const action of ['preview', 'submit']) { const r = await ask(who, { ...body, action }); assert.equal(r.status, 409); assert.match(r.data.error, /“Footer: About column” can’t be changed at the moment.*replaces every link/) }
    assert.equal(hub.puts, 0); assert.equal(f.db.website_versions.length, 1)
  }
  const { site, hub } = world(); site.home = null; assert.equal((await ask(LOHITH, put({ pages: { '/agenda/': { title: 'Agenda of the summit' } } }))).status, 200, 'everything else can still be saved'); assert.equal(hub.puts, 1)
})
test('a list that became unreadable is also refused when an editor’s change is approved or an earlier version is restored; going back to the website’s own list stays possible', async () => {
  const { site, hub, at, f } = world(); assert.equal((await ask(EDITOR, put(about([...ABOUT, SPEAKERS]), { live: false }))).data.pending, true); const v = at('pending')[0]; site.home = '<html></html>'
  assert.match((await get(read)).pending.changes[0], /could not be read/); assert.equal((await ask(LOHITH, { action: 'publish', version_id: v.id })).status, 409); assert.equal(hub.puts, 0); assert.equal((await ask(LOHITH, { action: 'reject', version_id: v.id })).status, 200)
  assert.equal((await ask(LOHITH, { action: 'restore', version_id: v.id, base: id(21), live: true })).status, 409)
  Object.assign(f.db.website_versions[0], { snapshot: { ...EMPTY, ...about(ABOUT) } }); hub.file = JSON.stringify({ ...EMPTY, ...about(ABOUT) }); const r = await ask(LOHITH, put({})); assert.equal(r.status, 200, r.data.error); assert.deepEqual(JSON.parse(hub.file).featured, {})
})
test('one link is added: the confirmation names it with its address, and the other links stay', async () => {
  const { hub } = world(), body = put(about([...ABOUT, SPEAKERS])); assert.deepEqual((await ask(LOHITH, { ...body, action: 'preview' })).data, { changes: ['Footer: About column: adds “Speakers” (/speakers/)'], notes: [], direct: true }); assert.equal(hub.puts, 0)
  const r = await ask(LOHITH, body); assert.equal(r.status, 200, r.data.error); assert.match(r.data.message, /Handed over to the website.*next build/); assert.deepEqual(JSON.parse(hub.file).featured['footer-about'], [...ABOUT, SPEAKERS])
  world(); const only = await ask(LOHITH, { ...put(about([{ path: '/blog/', label: 'Blog' }, { path: '/about/', label: 'DFS' }])), action: 'preview' })
  assert.deepEqual(only.data.changes, ['Footer: About column: removes “Past editions” (/past-editions/)', 'Footer: About column: “News” is now called “Blog” (/blog/)', 'Footer: About column: new order: Blog, DFS'])
})
test('the approver sees the same for the change of an editor', async () => {
  const { at, hub } = world(); await ask(EDITOR, put(about([...ABOUT.slice(1), SPEAKERS]), { live: false })); const p = (await get(read)).pending; assert.deepEqual(p.changes, ['Footer: About column: adds “Speakers” (/speakers/)', 'Footer: About column: removes “DFS” (/about/)'])
  assert.equal((await ask(LOHITH, { action: 'publish', version_id: at('pending')[0].id })).status, 200); assert.equal(hub.puts, 1)
})
test('DFWS has no such lists: the screen offers none and the server refuses one', async () => {
  const { at } = world(); assert.deepEqual((await get(lists, LOHITH, DFWS)).slots, []); const r = await ask(LOHITH, { ...put(about([SPEAKERS])), event_id: DFWS, base: null }); assert.equal(r.status, 400); assert.match(r.data.error, /no such list/); assert.equal(at('pending', DFWS).length, 0)
  assert.deepEqual((await get(lists)).slots.map((s: { current: unknown[]; why: null }) => [s.current.length, s.why]), [[8, null], [3, null], [2, null]])
})
test('a redirect to a page that does not open is refused, one that cannot be reached is named', async () => {
  const { site, hub, at } = world(); site.dead.add('/gone/'); site.down.add('/slow/'); site.leads['/loop/'] = `${O}/old/`
  for (const who of [LOHITH, EDITOR]) { const r = await ask(who, put({ redirects: [go('/old/', '/gone/')] }, { live: who === LOHITH })); assert.equal(r.status, 400); assert.match(r.data.error, /\/old\/ would lead to \/gone\/, and that page does not open/) }
  assert.match((await ask(LOHITH, put({ redirects: [go('/old/', '/loop/')] }))).data.error, /round in circles/); assert.equal(hub.puts, 0)
  assert.match((await ask(LOHITH, { ...put({ redirects: [go('/old/', '/slow/')] }), action: 'preview' })).data.notes[0], /Could not be checked.*\/slow\//); assert.match((await ask(LOHITH, { ...put({ redirects: [go('/old/', 'https://example.com/')] }), action: 'preview' })).data.notes[0], /another website.*could not be checked/)
  await ask(EDITOR, put({ redirects: [go('/old/', '/agenda/')] }, { live: false })); site.dead.add('/agenda/'); const v = at('pending')[0]; assert.equal((await ask(LOHITH, { action: 'publish', version_id: v.id })).status, 400, 'the page was deleted while the change waited'); assert.equal(hub.puts, 0)
})
test('an approver hands a redirect over once, an editor nothing; titles go out for both, also when the fields come in another order', async () => {
  let w = world(); const red = { redirects: [go('/old/', '/agenda/')] }; assert.equal((await ask(EDITOR, put(red, { live: false }))).data.pending, true); assert.equal(w.hub.puts, 0)
  w = world(); assert.equal((await ask(LOHITH, put(red))).status, 200); assert.equal(w.hub.puts, 1); assert.equal(w.at('published').length, 1); w = world(); assert.equal((await ask(LOHITH, put(red, { live: false }))).data.pending, true, 'a page from before this version'); assert.equal(w.hub.puts, 0)
  const title = { pages: { '/agenda/': { title: 'Agenda of the summit' } } }, turned = { redirects: [{ code: 301, to: '/agenda/', from: '/old/' }], organization: { url: `${O}/`, name: 'DFS' } } as unknown as Partial<SeoOverrides>, stored = { ...EMPTY, ...red, organization: { name: 'DFS', url: `${O}/` } }
  for (const who of [EDITOR, LOHITH]) { w = world(); Object.assign(w.f.db.website_versions[0], { snapshot: stored }); w.hub.file = JSON.stringify(stored); const r = await ask(who, put({ ...turned, ...title }, { live: false })); assert.equal(r.status, 200, r.data.error); assert.equal(r.data.pending, false); assert.equal(w.hub.puts, 1) }
  assert.ok(!needsApproval(stored, { ...EMPTY, ...turned, ...title }))
})
test('a file somebody edited by hand in GitHub is not overwritten', async () => {
  const edited = JSON.stringify({ ...EMPTY, redirects: [go('/by-hand/', '/agenda/')] })
  for (const file of [edited, '{ broken', '[]']) { const w = world(); w.hub.file = file; const r = await ask(LOHITH, put({ redirects: [go('/old/', '/agenda/')] })); assert.equal(r.status, 409); assert.match(r.data.error, /edited the settings file.*in GitHub/); if (file === edited) assert.match(r.data.error, /Visitors of \/by-hand\/ are sent to \/agenda\//); assert.equal(w.hub.file, file); assert.equal(w.hub.puts, 0); assert.equal(w.at('pending').length, 0); assert.equal(w.at('published')[0].id, id(21)) }
  const w = world(); w.hub.file = JSON.stringify({ banners: [], featured: {}, organization: null, redirects: [], pages: {} }, null, 4); assert.equal((await ask(LOHITH, put({ redirects: [go('/old/', '/agenda/')] }))).status, 200, 'only the order and spaces differ')
})
test('GitHub and errors: nothing is called saved or rejected that the website already has', async () => {
  const red = { redirects: [go('/old/', '/agenda/')] }; let w = world(); w.hub.mode = 'refuses'; let r = await ask(LOHITH, put(red)); assert.equal(r.status, 502); assert.match(r.data.error, /stays as it is/); assert.equal(w.at('pending').length, 0); assert.equal(w.at('published')[0].id, id(21))
  w = world(); w.hub.mode = 'takes it, then an error'; r = await ask(LOHITH, put(red)); assert.equal(r.status, 200, r.data.error); assert.equal(w.at('published')[0].snapshot.redirects.length, 1)
  // GitHub took it and then stopped answering: kept as waiting, and "Reject" finds out.
  w = world(); w.hub.mode = 'takes it, then silence'; r = await ask(LOHITH, put(red)); assert.equal(r.status, 502); assert.match(r.data.error, /not known whether/); const v = w.at('pending')[0]; assert.ok(v); assert.equal((await ask(LOHITH, { action: 'reject', version_id: v.id })).status, 503); assert.equal(w.at('pending').length, 1)
  w.hub.mode = 'ok'; r = await ask(LOHITH, { action: 'reject', version_id: v.id }); assert.equal(r.status, 200); assert.match(r.data.message, /Not rejected: the website already has this change/); assert.deepEqual(w.at('published').map(x => x.id), [v.id]); assert.equal(w.hub.puts, 1)
  // EventPilot could not record it: once more puts nothing into the code a second time.
  w = world(); let writes = 0; w.f.onCall((t, m) => { if (t === 'website_versions' && m === 'PATCH' && writes++ < 2) w.f.fail('website_versions', 1) }); r = await ask(LOHITH, put(red)); assert.equal(r.status, 500); assert.match(r.data.error, /could not record it/); const k = w.at('pending')[0]; assert.ok(k); r = await ask(LOHITH, { action: 'publish', version_id: k.id }); assert.equal(r.status, 200, r.data.error); assert.equal(w.hub.puts, 1); assert.equal(w.at('published').length, 1)
  w = world(); await ask(EDITOR, put(red, { live: false })); r = await ask(LOHITH, { action: 'reject', version_id: w.at('pending')[0].id }); assert.equal(r.status, 200); assert.equal(w.at('rejected').length, 1, 'an ordinary rejection')
})
test('logo, social links and the text of a pop-up are shown, each with what it was before', () => {
  const org = { name: 'DFS', url: `${O}/`, logo: `${O}/a.png`, sameAs: ['https://x.com/a'] }, pop = { id: 'pop-1', name: 'Early bird', type: 'popup' as const, enabled: true, title: 'Save', text: 'Until Friday', pages: 'all' as const, dismiss_days: 7 }, was = { ...EMPTY, organization: org, banners: [pop] }
  assert.deepEqual(seoChanges(was, { ...was, organization: { ...org, logo: `${O}/b.png`, sameAs: ['https://x.com/b'] } }), [`Organization for Google: logo “${O}/b.png”, before “${O}/a.png”`, 'Organization for Google: adds the social link https://x.com/b', 'Organization for Google: removes the social link https://x.com/a'])
  assert.deepEqual(seoChanges(was, { ...was, banners: [{ ...pop, text: 'Until Monday', button: 'Book', link: '/register/' }] }), ['Pop-up “Early bird”: message “Until Monday”, before “Until Friday”', 'Pop-up “Early bird”: button “Book”', 'Pop-up “Early bird”: button leads to “/register/”'])
  assert.equal(seoChanges(EMPTY, was).filter(x => /Until Friday|Save|a\.png|x\.com/.test(x)).length, 4)
})
test('an address of another website is never taken for a page of this one, and never opened', async () => {
  for (const x of [{ redirects: [go('/old/', '//example.org/x/')] }, { redirects: [go('//example.org/x/', '/agenda/')] }, { pages: { '//example.org/x/': { title: 'A title' } } }, about([{ path: '//example.org/x/', label: 'Elsewhere' }])]) assert.equal(validateOverrides({ ...EMPTY, ...x }).ok, false)
  assert.equal(validateOverrides({ ...EMPTY, redirects: [go('/old/', '/agenda/')] }).ok, true)
  world(); const inner = globalThis.fetch, opened: string[] = []; globalThis.fetch = (async (i: RequestInfo | URL, n?: RequestInit) => { opened.push(new URL(String(i instanceof Request ? i.url : i)).host); return inner(i as never, n) }) as typeof fetch
  const bad = ['//example.org/x/', 'http://10.0.0.1:8080/x', '/\\example.org/x/', 'agenda/'], r = await health(new NextRequest('http://localhost/x', { method: 'POST', headers: { cookie: `tcs_session=${encodeSession({ sid: LOHITH })}` }, body: JSON.stringify({ event_id: DFS, items: [...bad, '/agenda/'].map(path => ({ path, label: 'x' })) }) }))
  const { status } = await r.json() as { status: Record<string, { status: string }> }; for (const b of bad) assert.equal(status[b].status, 'unknown', b); assert.equal(status['/agenda/'].status, 'ok')
  assert.ok(opened.includes('dubaifintechsummit.com')); assert.ok(!opened.some(h => /example\.org|10\.0\.0\.1/.test(h)))
})
