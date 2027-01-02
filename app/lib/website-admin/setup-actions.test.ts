import { test } from 'node:test'
import assert from 'node:assert/strict'
import { NextRequest } from 'next/server'
import { fakeSupabase } from './testing/fake-supabase'
import { SERIES } from './profiles-list'
import { cancelSetup, correctChoice, launchSetup, saveWebsite, workOn } from './setup-actions'
import { nextJob, ticket, type Choices, type Job, type JobKey, type Looks, type SetupState } from './setup-flow'
import { changeSetup, createSetup, liveNow, loadSetup, setupTools, type Ctx } from './setup-store'
import { websitesInSetup } from './site-in-setup'
import { liveVersion } from './versions'

/* The whole setup against a database in memory and a small website that follows what is published, like the real router does. */
const E = 'event-ind', HOME = 'event-home', series = SERIES.find(s => s.key === 'worldaishow.com')!, req = () => new NextRequest('http://localhost/x'), B = '/indonesia/'
type Db = Record<string, Record<string, unknown>[]>
const ver = (id: string, event_id: string, kind: string, snapshot: unknown) => ({ id, event_id, kind, snapshot, status: 'published', note: null, created_by: 'l', created_at: '2026-12-01T00:00:00.000Z', published_at: '2026-12-01T00:00:00.000Z' })
const event = { id: E, name: 'World AI Show Indonesia 2027', status: 'planning', staff_portal_series_id: series.staffPortalSeriesId, actual_start_date: '2027-06-01', actual_end_date: '2027-06-02', public_venue_display: null, timezone: null }
function world(o: { follows?: boolean } = {}) {
  const site = { follows: o.follows ?? true, shut: new Set<string>(), visit: null as null | ((path: string) => void), body: '' }
  const f = fakeSupabase({
    events: [{ ...event }, { ...event, id: HOME, name: 'World AI Show Malaysia 2026' }], event_sites: [{ id: 'site-home', event_id: HOME, live_url: 'https://worldaishow.com/', commissioning_state: 'commissioned', current_event_id: null }], site_connections: [],
    staff_members: [['l', 'Lohith'], ['f', 'Fouzan']].map(([id, name]) => ({ id, name, email: `${name}@example.test`, access_enabled: true })), website_admin_approvers: ['l', 'f'].map(staff_id => ({ event_id: HOME, staff_id })), website_admin_recipients: [{ event_id: HOME, staff_id: 'f' }],
    website_versions: [ver('v1', HOME, 'tracking', { tags: [{ type: 'gtm', id: 'GTM-TEST1', label: 'Google Tag Manager', consent: 'necessary' }, { type: 'ga4', id: 'G-AAAAAAAAAA', label: 'Google Analytics', consent: 'analytics' }] }), ver('v2', HOME, 'seo', { pages: {}, redirects: [], organization: { name: 'World AI Show', url: 'https://worldaishow.com/' }, featured: {}, banners: [] })],
    website_content_state: [], website_admin_audit: [], task_manager_tasks: [], task_manager_task_types: [{ id: 'type', label: 'Web Dev' }],
  } as Db)
  const live = (kind: string) => (site.follows ? f.db.website_versions.filter(v => v.event_id === E && v.kind === kind && v.status === 'published').sort((a, b) => String(b.published_at).localeCompare(String(a.published_at)))[0]?.snapshot as Record<string, never> | undefined : undefined)
  f.web = u => {
    if (u.host === 'www.googletagmanager.com') return { status: 200, body: 'var data = {"resource": {"version":"1","tags":[{"function":"__googtag","vtp_tagId":"G-AAAAAAAAAA"}]}}' }
    if (u.host !== 'worldaishow.com') return null
    site.visit?.(u.pathname)
    const seo = live('seo') as unknown as { redirects: { from: string; to: string }[]; pages: Record<string, { title: string }>; event?: boolean; organization?: object } | undefined, red = seo?.redirects.find(r => r.from === u.pathname); if (red) return { status: 301, location: red.to }
    if (![B, `${B}a/`, `${B}b/`, `${B}hidden/`, '/'].includes(u.pathname) || site.shut.has(u.pathname)) return { status: 404 }
    const head = [(live('site_banner') as { on?: boolean } | undefined)?.on ? `<script defer src="/_site/setup.js" id="site-setup" data-site="${B}" data-gtm="GTM-TEST1"></script>` : '', u.pathname === B && seo?.organization ? '<script type="application/ld+json">{"@type":"Organization"}</script>' : '', u.pathname === B && seo?.event ? '<script type="application/ld+json">{"@type":"BusinessEvent","startDate":"2027-06-01"}</script>' : ''].join('')
    return { status: 200, body: `<html><head><title>${seo?.pages[u.pathname]?.title ?? 'World AI Show Indonesia'}</title>${head}</head><body><h1>World AI Show</h1><p>1 June 2027, Jakarta</p><a href="${B}a/">a</a><a href="${B}b/">b</a>${site.body}</body></html>` }
  }
  return { f, site }
}
const person = (id: string, name: string): Ctx => ({ series, homeId: HOME, role: 'approver', sid: id, me: { id, name }, event }), fouzan = person('f', 'Fouzan'), lohith = person('l', 'Lohith')
const details = { link: 'https://worldaishow.com/indonesia/', place: 'Indonesia', country: 'Indonesia', google_place: 'Jakarta, Indonesia' }
const at = () => new Date().toISOString()
const looks = (): Looks => ({
  cookies: { at: at(), note: '', tools: [{ key: 'gtm|GTM-TEST1', type: 'gtm', id: 'GTM-TEST1', label: 'Google Tag Manager', purpose: '', consent: 'necessary', status: 'series' }, { key: 'ga4|G-AAAAAAAAAA', type: 'ga4', id: 'G-AAAAAAAAAA', label: 'Google Analytics', purpose: '', consent: 'analytics', status: 'series' }, { key: 'meta|123456789012', type: 'meta', id: '123456789012', label: 'Meta', purpose: '', consent: 'marketing', status: 'ask' }] },
  forms: { at: at(), pages: 4, forms: [], hidden: [{ path: `${B}hidden/`, title: 'General enquiry', form: null, expected: false }], missing: [], note: '' }, ads: { at: at(), account: '', readable: false, why: '' },
  google: { at: at(), pages: 3, ownEvent: false, ownOrg: false, titles: [{ path: `${B}a/`, now: 'x', title: 'Page A' }], old: [{ from: `${B}old/`, why: '', to: `${B}b/` }], paths: [B, `${B}a/`, `${B}b/`], note: '' },
})
const choices = (): Choices => ({ cookies: { tools: { 'meta|123456789012': 'remove' } }, forms: { items: { [`page:${B}hidden/`]: { do: 'team', who: 'l' } } }, google: { items: { event: 'use', org: 'use', titles: 'use', old: 'use' }, titles: {}, old: {} }, ads: { use: true, prefix: 'WAIS_ID' }, people: { alerts: true } })
/** Registered, every step answered. */
async function prepared(o: { follows?: boolean } = {}) {
  const w = world(o), r = await saveWebsite(req(), fouzan, details); assert.ok(!('error' in r), JSON.stringify(r)); await changeSetup(E, s => ({ ...s, step: 7, looks: looks(), choices: choices() })); return w
}
const seen = async (c = fouzan) => ticket((await loadSetup(E))!.state, await liveNow(c), c.me.name), state = async (): Promise<SetupState> => (await loadSetup(E))!.state, job = async (k: JobKey): Promise<Job> => (await state()).launch!.jobs.find(j => j.key === k)!
const launch = async () => { const r = await launchSetup(req(), fouzan, await seen()); assert.ok(!('error' in r), JSON.stringify(r)) }
/** Works like the open page: one point after the other, until nothing is left or one point stops. */
async function run(until?: JobKey, c = fouzan) { for (let n = 0; n < 40; n++) { const j = nextJob((await state()).launch!.jobs); if (!j || j.key === until) return j; await workOn(req(), c, j.key); const now = nextJob((await state()).launch!.jobs); if (now?.key === j.key) return now } throw new Error('never ends') }
const again = (k: JobKey, x: object = { state: 'todo', at: null, since: null }) => changeSetup(E, s => { Object.assign(s.launch!.jobs.find(j => j.key === k)!, x); return s })
const setting = (f: ReturnType<typeof world>['f'], kind: string, status = 'published') => f.db.website_versions.filter(v => v.event_id === E && v.kind === kind && v.status === status)

test('registering: everything is there once, marked as in setup, and a second time changes nothing', async () => {
  const { f } = world(); await saveWebsite(req(), fouzan, details); const count = () => [f.db.event_sites.length, f.db.website_versions.length, f.db.website_admin_approvers.length, f.db.website_admin_recipients.length, f.db.website_content_state.length]
  assert.ok((await websitesInSetup()).has(E)); assert.equal(f.db.website_admin_approvers.filter(r => r.event_id === E).length, 2); assert.equal((await state()).startedBy, 'Fouzan'); const before = count(); await saveWebsite(req(), lohith, details); assert.deepEqual(count(), before)
})
test('registering breaks off at any write: the mark is there, and doing it again finishes it', async () => {
  for (const [table, nth] of [['event_sites', 1], ['website_admin_approvers', 1], ['website_admin_recipients', 1], ['website_versions', 1], ['website_versions', 2], ['website_admin_audit', 1], ['website_content_state', 2]] as const) {
    const { f } = world(); f.fail(table, nth); const first = await saveWebsite(req(), fouzan, details).catch((e: Error) => ({ error: e.message }))
    assert.ok('error' in first, `${table} ${nth}`); assert.ok((await websitesInSetup()).has(E), `${table} ${nth}: visible as not finished`)
    assert.ok(!('error' in await saveWebsite(req(), lohith, details)), `${table} ${nth}`); assert.equal(f.db.event_sites.filter(s => s.event_id === E).length, 1); assert.equal(setting(f, 'site_details').length, 1); assert.equal(setting(f, 'site_details', 'pending').length, 0); assert.ok(await loadSetup(E))
  }
  const { f } = world(); f.fail('website_content_state', 1); assert.ok('error' in await saveWebsite(req(), fouzan, details)); assert.equal(f.db.event_sites.length, 1, 'without the mark nothing is registered')
})
test('stopping a setup: all is taken back, also when it broke off half-way', async () => {
  for (const [table, nth] of [['none', 1], ['event_sites', 1], ['website_admin_approvers', 1], ['website_versions', 1], ['website_content_state', 1], ['website_content_state', 2], ['website_content_state', 3]] as const) {
    const { f } = world(); await saveWebsite(req(), fouzan, details); if (table !== 'none') { f.fail(table, nth); assert.ok('error' in await cancelSetup(req(), fouzan), `${table} ${nth}`); assert.ok((await websitesInSetup()).has(E), `${table} ${nth}: still on the list`) }
    assert.deepEqual(await cancelSetup(req(), fouzan), { cancelled: true }, `${table} ${nth}`)
    assert.equal(f.db.event_sites.length, 1); assert.equal(f.db.website_admin_approvers.length, 2); assert.equal(f.db.website_content_state.length, 0); assert.equal(setting(f, 'site_details').length, 0)
  }
  const { f } = world(); f.fail('event_sites', 1); await saveWebsite(req(), fouzan, details).catch(() => null); assert.equal(await loadSetup(E), null); assert.deepEqual(await cancelSetup(req(), fouzan), { cancelled: true }); assert.equal((await websitesInSetup()).size, 0)
})
test('a setup that went live cannot be stopped, and one for a website that was live before leaves the website alone', async () => {
  await prepared(); await launch(); assert.ok('error' in await cancelSetup(req(), fouzan))
  const { f } = await prepared(); f.db.website_content_state = f.db.website_content_state.filter(r => r.path !== '__in_setup__'); assert.deepEqual(await cancelSetup(req(), fouzan), { cancelled: true }); assert.equal(f.db.event_sites.length, 2); assert.equal(setting(f, 'site_details').length, 1)
})

test('going live: everything once, seen on the website, starting point last', async () => {
  const { f } = await prepared(); await launch(); assert.equal(await run(), null); const s = await state()
  assert.deepEqual(s.launch!.jobs.map(j => `${j.key}:${j.state}`), ['banner:done', 'tools:done', 'google:done', 'ads:done', 'alerts:done', 'tasks:done', 'join:done', 'seeBanner:done', 'seeTools:done', 'seeGoogle:done', 'start:done'])
  assert.match((await job('seeBanner')).detail, /all 4 pages checked/, 'the unlinked page is checked too'); assert.match((await job('seeTools')).detail, /^2 approved tools found/); assert.match((await job('seeGoogle')).detail, /1 old address\./, 'one address, not both spellings')
  assert.equal(f.db.task_manager_tasks.length, 2); assert.ok(!(await websitesInSetup()).has(E)); for (const k of ['site_banner', 'tracking', 'seo', 'ads_settings', 'visit_alerts']) assert.equal(setting(f, k).length, 1, k); assert.ok(f.db.website_content_state.some(r => r.path === '__pages__'))
  assert.deepEqual((await setupTools(E))?.planned, ['meta|123456789012']); assert.equal(await setupTools(HOME), null, 'a website without the guided setup is read as before')
})
test('going through the steps again: the last run stays true, other people’s changes are caught first, and stopping brings it back', async () => {
  const { f, site } = await prepared(); await launch(); await run(); await changeSetup(E, s => ({ ...s, done: { at: at(), by: 'Fouzan' } })); const reopen = () => changeSetup(E, s => ({ ...s, prior: { looks: s.looks, choices: s.choices, launch: s.launch, done: s.done }, step: 7, looks: {}, launch: null, done: null }))
  await reopen(); assert.deepEqual((await setupTools(E))?.planned, ['meta|123456789012'], 'the daily check keeps reading everything'); assert.deepEqual(await cancelSetup(req(), fouzan), { cancelled: true }); const back = await state(); assert.ok(back.done && back.launch && !back.prior); assert.equal(f.db.event_sites.length, 2); assert.equal(setting(f, 'site_details').length, 1)
  // Somebody changed the website, and the second run puts a new title live: theirs is kept as a change, the new title is not.
  await reopen(); await changeSetup(E, s => ({ ...s, looks: { ...looks(), google: { ...looks().google!, titles: [{ path: `${B}b/`, now: 'x', title: 'Page B' }], old: [] } }, choices: choices() })); site.body = '<p>A new paragraph nobody has told us about, on every page.</p>'
  await launch(); assert.equal((await state()).launch!.jobs[0].key, 'catchUp'); const first = (await state()).launch!.jobs[0]; await workOn(req(), fouzan, 'catchUp'); assert.equal((await job('catchUp')).state, 'done', (await job('catchUp')).detail); assert.match((await job('catchUp')).detail, /found and kept under Changes/); assert.equal(first.state, 'todo')
  assert.equal(await run(), null); assert.match((await job('seeGoogle')).detail, /Seen: .*1 page title\. Also there, set outside this setup run: 1 page title/)
})
test('the website does not open while the changes are caught: nothing goes live', async () => {
  const { f, site } = await prepared(); await launch(); await run(); await changeSetup(E, s => ({ ...s, prior: { looks: s.looks, choices: s.choices, launch: s.launch, done: s.done }, looks: { ...looks(), google: { ...looks().google!, titles: [{ path: `${B}b/`, now: 'x', title: 'Page B' }], old: [] } }, choices: choices(), launch: null, done: null }))
  await launch(); for (const p of [B, `${B}a/`, `${B}b/`, `${B}hidden/`]) site.shut.add(p); const n = f.db.website_versions.length, stop = await run(); assert.equal(stop?.key, 'catchUp'); assert.ok(['failed', 'waiting'].includes(stop!.state)); assert.equal(f.db.website_versions.length, n)
})
test('going live: every write that can fail is survived, without anything twice', async () => {
  for (const [table, most] of [['website_versions', 11], ['website_admin_audit', 7], ['task_manager_tasks', 2]] as const) for (let nth = 1; nth <= most; nth++) {
    const { f } = await prepared(); await launch(); f.fail(table, nth)
    for (let n = 0; n < 4; n++) { const stop = await run(); if (!stop) break; assert.equal(stop.state, 'failed', `${table} ${nth}`); await again(stop.key) }
    assert.equal(nextJob((await state()).launch!.jobs), null, `${table} ${nth}`); for (const k of ['site_banner', 'tracking', 'seo', 'ads_settings', 'visit_alerts']) { assert.equal((await liveVersion(E, k)) !== null, true); assert.equal(setting(f, k, 'pending').length, 0, `${table} ${nth} ${k}`) }
    assert.equal(f.db.task_manager_tasks.length, 2, `${table} ${nth}`)
  }
})
test('tasks: one was created and its number could not be saved: the retry makes no second one', async () => {
  const { f } = await prepared(); await launch(); await run('tasks'); let armed = true
  f.onCall((t, m) => { if (armed && t === 'task_manager_tasks' && m === 'POST') { armed = false; f.fail('website_content_state', 1) } })
  const stop = await run(); assert.equal(stop?.key, 'tasks'); assert.equal(stop?.state, 'failed'); assert.equal(f.db.task_manager_tasks.length, 1); await again('tasks'); await run(); assert.equal(f.db.task_manager_tasks.length, 2); assert.equal(Object.keys((await state()).tasks).length, 2)
})
test('the website has not followed yet: nothing is confirmed, no tool counts as found, and the starting point waits', async () => {
  const { f, site } = await prepared({ follows: false }); await launch(); let stop = await run(); assert.equal(stop?.key, 'seeBanner'); assert.equal(stop?.state, 'waiting'); assert.match(stop!.detail, /0 of 4/)
  await again('seeBanner', { since: '2026-01-01T00:00:00.000Z', state: 'waiting' }); stop = await run(); assert.equal((await job('seeBanner')).state, 'late'); assert.match((await job('seeBanner')).detail, /private window.*worldaishow-router/, 'says what to check')
  assert.equal(stop?.key, 'seeTools'); assert.equal(stop?.state, 'waiting', '0 approved tools found is not a confirmation'); await again('seeTools', { state: 'skipped' }); await again('seeGoogle', { state: 'skipped' }); assert.equal(await run(), null)
  assert.equal((await job('start')).state, 'auto'); assert.ok(!f.db.website_content_state.some(r => r.path === '__pages__'), 'the first daily check takes it')
  site.follows = true; for (const k of ['seeBanner', 'seeTools', 'seeGoogle', 'start'] as const) await again(k); assert.equal(await run(), null); for (const k of ['seeBanner', 'seeTools', 'seeGoogle', 'start'] as const) assert.equal((await job(k)).state, 'done', k)
})
test('an approved tool that is missing, and one nobody approved, need a person', async () => {
  const { f, site } = await prepared(); await launch(); await run('seeTools'); const reg = f.db.website_versions.find(v => v.event_id === E && v.kind === 'tracking')!.snapshot as { tags: object[] }
  reg.tags.push({ type: 'linkedin', id: '7183884', label: 'LinkedIn', consent: 'marketing' }); site.body = `<script>fbq('init','999999999999')</script>`; await run(); const j = await job('seeTools'); assert.equal(j.state, 'open'); assert.match(j.detail, /999999999999 is on the home page but not approved/); assert.match(j.detail, /LinkedIn Insight 7183884 is approved but not there/)
})
test('a colleague’s SEO change made while the pages are visited stays', async () => {
  const { f, site } = await prepared(); await launch(); await run('google'); let once = true
  site.visit = () => { if (once) { once = false; f.db.website_versions.push({ ...ver('theirs', E, 'seo', { pages: { [`${B}b/`]: { title: 'Typed by Lohith' } }, redirects: [], organization: null, featured: {}, banners: [] }), published_at: new Date(Date.now() - 50).toISOString() }) } }
  await workOn(req(), fouzan, 'google'); assert.ok(!once, 'the change came in during the visits'); assert.equal((await job('google')).state, 'done')
  const pages = ((await liveVersion(E, 'seo'))!.snapshot as { pages: Record<string, { title: string }> }).pages; assert.equal(pages[`${B}b/`]?.title, 'Typed by Lohith'); assert.equal(pages[`${B}a/`]?.title, 'Page A')
})
test('a colleague’s SEO change that goes live at the last moment is merged, not undone', async () => {
  const { f } = await prepared(); await launch(); await run('google'); let once = true
  f.onCall((t, m) => { if (once && t === 'website_admin_audit' && m === 'POST') { once = false; f.db.website_versions.push({ ...ver('theirs', E, 'seo', { pages: { [`${B}b/`]: { title: 'Typed by Lohith' } }, redirects: [], organization: null, featured: {}, banners: [] }), published_at: new Date(Date.now() - 50).toISOString() }) } })
  await workOn(req(), fouzan, 'google'); assert.equal((await job('google')).state, 'done'); const pages = ((await liveVersion(E, 'seo'))!.snapshot as { pages: Record<string, { title: string }> }).pages; assert.equal(pages[`${B}b/`]?.title, 'Typed by Lohith'); assert.equal(pages[`${B}a/`]?.title, 'Page A'); assert.equal(setting(f, 'seo').length, 1); assert.equal(setting(f, 'seo', 'pending').length, 0)
})

test('launch: refused when a colleague changed something after the tick, or when the reading is a day old', async () => {
  const { f } = await prepared(), ticked = await seen(); await changeSetup(E, s => ({ ...s, choices: { ...s.choices, ads: { use: false, prefix: '' } }, stamps: { ads: { rev: 2, by: 'Lohith', byId: 'l', at: at() } } }))
  const r = await launchSetup(req(), fouzan, ticked); assert.ok('error' in r && r.moved && /Lohith changed something/.test(r.error)); assert.equal((await state()).launch, null); assert.ok('error' in await launchSetup(req(), fouzan, undefined))
  await changeSetup(E, s => { s.looks.forms!.at = new Date(Date.now() - 25 * 3_600_000).toISOString(); return s }); const old = await launchSetup(req(), fouzan, await seen()); assert.ok('error' in old && /more than a day ago/.test(old.error)); assert.equal(setting(f, 'site_banner').length, 0)
})
test('launch: a page that does not open is found before anything goes live', async () => {
  const { site } = await prepared(); site.shut.add(`${B}b/`); const r = await launchSetup(req(), fouzan, await seen()); assert.ok('error' in r && r.step === 4 && r.error.includes(`${B}b/ does not open`)); assert.equal((await state()).launch, null)
})
test('after the launch only the impossible choice can be corrected', async () => {
  const { f, site } = await prepared(); await launch(); site.shut.add(`${B}b/`); const stop = await run(); assert.equal(stop?.key, 'google'); assert.deepEqual(stop?.fix, { part: 'google', keys: [`${B}b/`] })
  assert.ok('error' in await correctChoice(fouzan, 'google', { old: { [`${B}old/`]: `${B}b/` } })); assert.ok('error' in await correctChoice(fouzan, 'tasks', { who: 'l' }))
  assert.deepEqual(await correctChoice(fouzan, 'google', { old: { [`${B}old/`]: `${B}a/`, '/x/': '/y/' } }), { ok: true }); f.db.staff_members.find(p => p.id === 'l')!.access_enabled = false
  const next = await run(); assert.equal(next?.key, 'tasks'); assert.equal(next?.fix?.part, 'forms'); assert.ok('error' in await correctChoice(fouzan, 'tasks', { who: 'l' })); assert.ok(!('error' in await correctChoice(fouzan, 'tasks', { who: 'f' })))
  const shut = await run(); assert.equal(shut?.key, 'seeBanner'); assert.match(shut!.detail, /b\/ did not open/); site.shut.clear(); assert.equal(await run(), null)
  assert.ok(!('/x/' in (await state()).choices.google!.old)); assert.ok(f.db.task_manager_tasks.every(t => t.assigned_to === 'f'))
  const later = await prepared(); await launch(); later.site.shut.add(`${B}b/`); await run(); await correctChoice(fouzan, 'google', { later: true }); later.site.shut.clear(); assert.equal(await run(), null); assert.equal(((await liveVersion(E, 'seo'))!.snapshot as { redirects: object[] }).redirects.length, 0)
})
test('two open pages: one piece of work is done once', async () => {
  const { f } = await prepared(); await launch(); await Promise.all([workOn(req(), fouzan, 'banner'), workOn(req(), lohith, 'banner')]); assert.equal(setting(f, 'site_banner').length, 1); assert.equal(f.db.website_admin_audit.filter(a => a.action === 'setup_banner_published').length, 1)
})
test('a setup cannot be started twice', async () => { world(); await createSetup(E, 'Fouzan'); await createSetup(E, 'Lohith'); assert.equal((await state()).startedBy, 'Fouzan') })
