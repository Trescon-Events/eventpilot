import { test } from 'node:test'
import assert from 'node:assert/strict'
import { fakeSupabase } from './testing/fake-supabase'
import { blocker, canStart, clash, countryCode, finished, goodForms, headline, jobsFor, nextJob, oldLooks, openPoints, plan, suggestPrefix, ticket, tooLate, undone, WAIT_LIMIT_MS, type Choices, type Job, type Looks, type Now, type SetupState } from './setup-flow'
import { cleanChoice } from './setup-clean'
import { changeSetup, createSetup, loadSetup } from './setup-store'
import { likelyPage, oldAddresses, titleFixes } from './google-suggest'
import { plainError } from './plain-error'
import { hasBanner } from './setup-launch'
import { compare, pageTools, scanTracking, scanWebsite } from './tracking'
import { checkDetails, suggestPlace } from './site-details'
import { seriesMembers } from './series-summary'
import { eventFacts } from './site-setup-store'
import { leaveSetup, markInSetup, markLaunched, quietWebsites, websitesInSetup } from './site-in-setup'

const now = (o: Partial<Now> = {}): Now => ({
  details: { link: 'worldaishow.com/indonesia/', place: 'Indonesia', country: 'Indonesia', googlePlace: 'Jakarta, Indonesia' }, banner: { on: false, since: null }, tools: null, seo: { event: false, org: false, titles: [], redirects: [] },
  facts: { name: 'World AI Show Indonesia 2027', place: 'Jakarta, Indonesia', start: '2027-06-15', end: '2027-06-16' }, factsWhy: '', org: { name: 'World AI Show', url: 'https://worldaishow.com/' }, ads: { prefix: '', account: '1', others: [{ name: 'World AI Show Philippines', prefix: 'WAIS_PH' }], suggested: 'WAIS_ID', connected: true },
  alerts: { saved: false, on: false, from: null }, baseline: null, inSetup: true, email: { on: true, to: ['team@example.test'], time: '08:00' }, approvers: [{ id: 'l', name: 'Lohith' }], told: [{ id: 'f', name: 'Fouzan' }], team: [{ id: 'l', name: 'Lohith' }], code: null, ...o,
})
const looks: Looks = {
  cookies: { at: '', note: '', tools: [{ key: 'ga4|G-1', type: 'ga4', id: 'G-1', label: 'Google Analytics', purpose: '', consent: 'analytics', status: 'series' }, { key: 'meta|9', type: 'meta', id: '9', label: 'Meta', purpose: '', consent: 'marketing', status: 'ask' }] },
  forms: { at: '', pages: 20, missing: [], note: '', forms: [{ id: 'a', name: 'Speaker enquiry', pages: ['/x/'], problems: [] }], hidden: [{ path: '/indonesia/general-enquiry/', title: 'General enquiry', form: 'General', expected: false }] },
  google: { at: '', pages: 20, ownEvent: false, ownOrg: false, note: '', paths: ['/indonesia/'], titles: [{ path: '/indonesia/a/', now: 'Home', title: 'A page' }, { path: '/indonesia/b/', now: 'Home', title: 'B page' }], old: [{ from: '/indonesia/old/', why: '', to: '' }] }, ads: { at: '', account: '1', readable: true, why: '' },
}
const all: Choices = { cookies: { tools: { 'meta|9': 'remove' } }, forms: { items: { 'page:/indonesia/general-enquiry/': { do: 'team', who: 'l' } } }, google: { items: { event: 'use', org: 'use', titles: 'use', old: 'later' }, titles: {}, old: {} }, ads: { use: true, prefix: 'WAIS_ID' }, people: { alerts: true } }
const keys = (j: Job[]) => j.map(x => x.key)

test('every step says why it cannot continue, and lets go when it is settled', () => {
  const none = { looks: {}, choices: {} }
  for (const p of ['cookies', 'forms', 'google', 'ads', 'people'] as const) { assert.notEqual(blocker(p, none, now()), '', p); assert.equal(blocker(p, { looks, choices: all }, now()), '', p) }
  assert.match(blocker('cookies', { looks, choices: {} }, now()), /Meta/); assert.match(blocker('forms', { looks, choices: {} }, now()), /General enquiry/)
  const g = (x: Partial<Choices['google']>) => blocker('google', { looks, choices: { google: { ...all.google, ...x } } }, now())
  assert.match(g({ items: { ...all.google.items, old: 'use' } }), /Choose a page/); assert.match(g({ titles: { '/indonesia/a/': 'B page' } }), /the same/); assert.match(g({ titles: { '/indonesia/a/': ' ' } }), /empty/)
})
test('ads: the start of the name comes from the series and the country, and never overlaps', () => {
  assert.deepEqual(['Indonesia', 'UAE', 'Philippines', 'Vietnam', 'Saudi Arabia', 'Atlantis'].map(countryCode), ['ID', 'AE', 'PH', 'VN', 'SA', ''])
  assert.equal(suggestPrefix('WAIS', 'Indonesia', 'Indonesia', []), 'WAIS_ID')
  assert.equal(suggestPrefix('WAIS', 'Enterprise India', 'India', [{ name: 'Mumbai', prefix: 'WAIS_IN' }]), 'WAIS_ENTERPRISE_INDIA')
  assert.ok(clash('WAIS_PH2', [{ name: 'x', prefix: 'WAIS_PH' }])); assert.ok(clash('WAIS', [{ name: 'x', prefix: 'WAIS_PH' }])); assert.equal(clash('WAIS_ID', [{ name: 'x', prefix: 'WAIS_PH' }]), null)
  assert.match(blocker('ads', { looks, choices: { ads: { use: true, prefix: 'WAIS_PH' } } }, now()), /Philippines uses/); assert.match(blocker('ads', { looks, choices: { ads: { use: true, prefix: 'x' } } }, now()), /capital/)
})
test('the summary and the work only hold what really changes', () => {
  const s = { looks, choices: all, tasks: {} }
  assert.deepEqual(keys(jobsFor(s, now())), ['banner', 'tools', 'google', 'ads', 'alerts', 'tasks', 'join', 'seeBanner', 'seeTools', 'seeGoogle', 'start'])
  const live = now({ banner: { on: true, since: '2027-01-01' }, tools: [{ type: 'ga4', id: 'G-1', label: 'Google Analytics', consent: 'analytics' }], seo: { event: true, org: true, titles: [], redirects: [] }, ads: { ...now().ads, prefix: 'WAIS_ID' }, alerts: { saved: true, on: true, from: '2027-01-31' }, baseline: '2027-01-01', inSetup: false })
  const quiet = { looks: { ...looks, google: { ...looks.google!, titles: [], old: [] }, forms: { ...looks.forms!, hidden: [] } }, choices: { ...all, forms: { items: {} } }, tasks: { 'tool:meta|9': 't' } }
  assert.deepEqual(keys(jobsFor(quiet, live)), ['seeBanner', 'seeTools', 'seeGoogle']); assert.ok(plan(quiet, live).every(l => !l.changes.length)); assert.ok(plan(s, now()).some(l => l.changes.includes('Task for Lohith: General enquiry')))
})
test('work goes on where it stopped, and a step in progress is not started twice', () => {
  const j = (state: Job['state'], at: string | null = null): Job => ({ key: 'banner', state, detail: '', at, since: at }), t = Date.parse('2027-01-01T10:00:00Z')
  assert.ok(!canStart(j('running', '2027-01-01T09:59:00Z'), t)); assert.ok(canStart(j('running', '2027-01-01T09:50:00Z'), t)); assert.ok(canStart(j('waiting'), t)); assert.ok(canStart(j('failed'), t)); assert.ok(!canStart(j('done'), t)); assert.ok(!canStart(j('late'), t))
  assert.equal(nextJob([j('done'), j('failed'), j('todo')])?.state, 'failed'); assert.equal(nextJob([j('done'), j('late')]), null); assert.ok(tooLate(new Date(t - WAIT_LIMIT_MS).toISOString(), t)); assert.ok(!tooLate(null, t))
})
test('the last page names what is open, and who', () => {
  const s = { v: 1, step: 7, startedBy: 'Lohith', startedAt: '', looks, choices: all, stamps: {}, tasks: { 'page:/indonesia/general-enquiry/': 't1' }, done: { at: '', by: 'Lohith' }, launch: { at: '', by: 'Lohith', jobs: [{ key: 'seeTools', state: 'open', detail: 'X is not approved.', at: null, since: null }, { key: 'ads', state: 'skipped', detail: 'Y', at: null, since: null }] } } as SetupState
  const o = openPoints(s, now(), '/w').map(x => `${x.what} > ${x.who}`)
  assert.ok(!o.some(x => x.includes('X is not approved')), 'a proof has its own row'); assert.ok(o.some(x => x === 'Campaign names: Y > Lohith, left for later')); assert.ok(o.some(x => x === 'Remove Meta from the website > Lohith')); assert.ok(o.some(x => x === 'Add a link to “General enquiry” > Lohith, task created')); assert.ok(o.some(x => x.startsWith('Old addresses')))
})
test('only known answers are saved', () => {
  assert.deepEqual(cleanChoice('cookies', { tools: { a: 'allow', b: 'x' } }), { tools: { a: 'allow' } }); assert.deepEqual(cleanChoice('forms', { items: { a: { do: 'team', who: 'l', x: 1 }, b: { do: 'no' } } }), { items: { a: { do: 'team', who: 'l' } } })
  assert.deepEqual(cleanChoice('ads', { use: true, prefix: ' wais_id ' }), { use: true, prefix: 'WAIS_ID' }); assert.equal(cleanChoice('people', {}), null); assert.equal(cleanChoice('people', null), null)
})
test('two people saving at the same moment: both changes are kept', async () => {
  const f = fakeSupabase({ website_content_state: [] }); await createSetup('e', 'Lohith'); await createSetup('e', 'Fouzan'); assert.equal((await loadSetup('e'))?.state.startedBy, 'Lohith')
  let once = true; f.onCall((t, m) => { if (m === 'PATCH' && once) { once = false; const r = f.db.website_content_state[0]; r.content_hash = '2'; r.findings = { ...(r.findings as object), step: 5 } } })
  const r = await changeSetup('e', s => ({ ...s, tasks: { a: 'b' } })); assert.equal(r.state.step, 5); assert.deepEqual(r.state.tasks, { a: 'b' }); assert.equal(r.rev, 3)
})
test('the daily email leaves out a website that is still being set up', async () => {
  const d = (base: string, place: string) => ({ series: 'worldaishow.com', live_url: `https://worldaishow.com${base}`, place, country: place }), v = (event_id: string, snapshot: object) => ({ id: event_id, event_id, kind: 'site_details', snapshot, status: 'published', published_at: '2027-01-01' })
  fakeSupabase({ website_content_state: [], event_sites: [{ id: 's1', event_id: 'a', live_url: 'https://worldaishow.com/indonesia/', commissioning_state: 'in_progress' }, { id: 's2', event_id: 'b', live_url: 'https://worldaishow.com/vietnam/', commissioning_state: 'in_progress' }], website_versions: [v('a', d('/indonesia/', 'Indonesia')), v('b', d('/vietnam/', 'Vietnam'))] })
  const ids = async () => (await seriesMembers('World AI Show')).map(m => m.id).sort()
  await markInSetup('b'); assert.deepEqual(await ids(), ['a']); await leaveSetup('b'); assert.deepEqual(await ids(), ['a', 'b'])
})
test('a website in setup is marked, and the mark goes when it is live', async () => {
  fakeSupabase({ website_content_state: [] }); assert.ok(await markInSetup('e')); assert.deepEqual([...await websitesInSetup()], ['e']); assert.ok(await leaveSetup('e')); assert.equal((await websitesInSetup()).size, 0)
})

const facts = (title: string, h1: string, links: string[] = []) => ({ title, h1: [h1], links, noindex: false }), page = (path: string, title: string, h1: string, links?: string[]) => ({ path, status: 200, inSitemap: true, movedTo: null, facts: facts(title, h1, links) })
type In = Parameters<typeof titleFixes>[0]
const input = { base: '/indonesia/', origin: 'https://worldaishow.com', google: [{ path: '/indonesia/media-partners', impressions: 12, probe: { status: 404 } }], linkProbes: [{ path: '/indonesia/gone/', status: 404, external: false }], pages: [page('/indonesia/', 'World AI Show Indonesia', 'World AI Show', ['/indonesia/gone/']), page('/indonesia/speaker-enquiry/', 'World AI Show Indonesia', 'Speak with us'), page('/indonesia/media-enquiry/', 'World AI Show Indonesia', ''), page('/indonesia/attend/media-partner/', 'Media partners', 'Media')] } as unknown as In
test('pages with the same title get their own; the home page keeps it', () => assert.deepEqual(titleFixes(input, 'World AI Show Indonesia').map(t => [t.path, t.title]), [['/indonesia/speaker-enquiry/', 'Speak with us | World AI Show Indonesia'], ['/indonesia/media-enquiry/', 'Media enquiry | World AI Show Indonesia']]))
test('old addresses: found in Google and in links, with the likely new page or none', () => {
  const r = oldAddresses(input, [], () => true); assert.deepEqual(r.list.map(o => [o.from, o.to]), [['/indonesia/gone/', ''], ['/indonesia/media-partners/', '/indonesia/attend/media-partner/']])
  assert.equal(oldAddresses(input, ['/indonesia/media-partners'], () => true).list.length, 1); assert.equal(likelyPage('/indonesia/zzz/', r.paths, '/indonesia/'), '')
})
test('the banner only counts when it is the one of this website', () => { const t = (s: string) => `<head><script defer src="/_site/setup.js" id="site-setup" data-site="${s}" data-gtm="G"></script>`; assert.ok(hasBanner(t('/indonesia/'), '/indonesia/')); assert.ok(!hasBanner(t('/'), '/indonesia/')); assert.ok(!hasBanner('<p>site-setup</p>', '/indonesia/')) })

test('tools written straight into a page are found, each once', () => {
  assert.deepEqual(pageTools(`<script>fbq('init', '123456789012345');</script><img src="https://www.facebook.com/tr?id=123456789012345"><script src="https://www.googletagmanager.com/gtag/js?id=G-ABCDEF1234"></script>_linkedin_partner_id = "7183884"; (window,document,"clarity","script","abcd123456") \\"clarity\\",\\"script\\",\\"zzzz123456\\"`).map(t => `${t.type}|${t.id}`), ['meta|123456789012345', 'ga4|G-ABCDEF1234', 'linkedin|7183884', 'clarity|abcd123456', 'clarity|zzzz123456'])
  assert.deepEqual(pageTools('<p>We love Facebook and clarity</p>'), [])
})

test('the place for Google is kept with the website, and the venue of the event always wins', () => {
  const d = { series: 'worldaishow.com', live_url: 'https://worldaishow.com/indonesia/', place: 'Indonesia', country: 'Indonesia' }, ok = checkDetails({ ...d, google_place: '  Jakarta,  Indonesia ' })
  assert.ok(ok.ok && ok.value.google_place === 'Jakarta, Indonesia'); const none = checkDetails(d); assert.ok(none.ok && !none.value.google_place); assert.ok(!checkDetails({ ...d, google_place: '<b>x</b>' }).ok)
  const e = { name: 'X', actual_start_date: '2027-06-15', actual_end_date: '2027-06-16', public_venue_display: null, timezone: null } as Parameters<typeof eventFacts>[0], at = new Date('2027-01-01')
  assert.equal(eventFacts(e, { country: 'Indonesia', place: 'Jakarta, Indonesia' }, at)?.place, 'Jakarta, Indonesia'); assert.equal(eventFacts({ ...e!, public_venue_display: 'Grand Hall' }, { country: 'Indonesia', place: 'Jakarta' }, at)?.place, 'Grand Hall, Indonesia'); assert.equal(eventFacts(e, { country: 'Indonesia' }, at)?.place, 'Indonesia')
  assert.equal(suggestPlace('Indonesia', ['World AI Show', 'Meet us in Jakarta']).place, 'Jakarta, Indonesia')
})

const done = (key: Job['key'], state: Job['state'] = 'done'): Job => ({ key, state, detail: '', at: null, since: null })
test('a website is only called set up when everything was seen', () => {
  const all_ = [done('banner'), done('seeBanner'), done('seeTools'), done('seeGoogle'), done('start')]; assert.equal(headline('X', all_), 'X is set up'); assert.ok(finished({ done: { at: '', by: '' }, launch: { at: '', by: '', jobs: all_ } }))
  for (const state of ['late', 'skipped'] as const) { const jobs = [done('banner'), done('seeBanner', state), done('seeTools'), done('start', 'auto')]; assert.equal(headline('X', jobs), 'Almost done: the cookie banner is not visible yet'); assert.deepEqual(keys(undone(jobs)), ['seeBanner']); assert.ok(!finished({ done: { at: '', by: '' }, launch: { at: '', by: '', jobs } })) }
  assert.match(headline('X', [done('seeBanner'), done('seeTools', 'open')]), /tools/); assert.match(headline('X', [done('seeGoogle', 'late')]), /Google/); assert.match(headline('X', [done('ads', 'skipped')]), /Campaign names/)
})
test('the tick belongs to one list: any change by anybody makes it another one', () => {
  const stamp = (rev: number) => ({ rev, by: 'Lohith', byId: 'l', at: '' }), s = { looks, choices: all, tasks: {}, stamps: { ads: stamp(1) } }, t = ticket(s, now(), 'Fouzan')
  assert.equal(ticket(structuredClone(s), now(), 'Fouzan'), t); assert.notEqual(ticket({ ...s, stamps: { ads: stamp(2) } }, now(), 'Fouzan'), t); assert.notEqual(ticket({ ...s, looks: { ...looks, forms: { ...looks.forms!, at: 'later' } } }, now(), 'Fouzan'), t); assert.notEqual(ticket(s, now({ banner: { on: true, since: null } }), 'Fouzan'), t)
})
test('what was read more than a day ago is read again', () => {
  const t = Date.parse('2027-01-02T10:00:00Z'), l = (at: string) => ({ forms: { ...looks.forms!, at } }); assert.deepEqual(oldLooks(l('2027-01-01T09:59:00Z'), t), ['forms']); assert.deepEqual(oldLooks(l('2027-01-01T10:01:00Z'), t), [])
})
test('the starting point is taken again when the setup itself changes the pages', () => {
  const quiet = now({ banner: { on: true, since: '' }, baseline: '2027-01-01' }), s = { looks, choices: { ...all, google: { ...all.google, items: {} } }, tasks: {} }
  assert.ok(!keys(jobsFor(s, quiet)).includes('start')); assert.ok(keys(jobsFor({ ...s, choices: all }, quiet)).includes('start')); assert.ok(keys(jobsFor(s, now({ baseline: '2027-01-01' }))).includes('start'))
})
test('a form on unlinked pages is not also counted as correct, and a task needs a person who is still there', () => {
  const forms = { ...looks.forms!, forms: [...looks.forms!.forms, { id: 'g', name: 'General', pages: ['/indonesia/general-enquiry/'], problems: [] }] }; assert.equal(goodForms(forms).length, 1); assert.ok(plan({ looks: { ...looks, forms }, choices: all, tasks: {} }, now()).some(l => l.now.includes('1 form correct')))
  assert.match(blocker('forms', { looks, choices: all }, now({ team: [{ id: 'f', name: 'Fouzan' }] })), /Choose who gets the task/); assert.match(blocker('cookies', { looks, choices: all }, now({ team: [] })), /approver/)
})
test('the daily email is only promised when it is switched on', () => {
  const s = { looks, choices: all, tasks: {} }; assert.ok(plan(s, now())[0].changes[0].includes('daily email')); assert.ok(!plan(s, now({ email: { on: false, to: [], time: '' } }))[0].changes[0].includes('email'))
})
test('a forgotten setup does not leave a website unwatched, and stays on the list', async () => {
  const f = fakeSupabase({ website_content_state: [] }), ago = (days: number) => { f.db.website_content_state[0].checked_at = new Date(Date.now() - days * 86_400_000).toISOString() }, quiet = async () => [...await quietWebsites()].length
  await markInSetup('e', 'Lohith'); ago(13); assert.equal(await quiet(), 1); ago(14.1); assert.equal(await quiet(), 0); assert.equal((await websitesInSetup()).size, 1)
  await markLaunched('e'); assert.equal(await quiet(), 1); ago(0.9); assert.equal(await quiet(), 1); ago(1.1); assert.equal(await quiet(), 0); assert.equal((await websitesInSetup()).size, 1); await markLaunched('other'); assert.equal((await websitesInSetup()).size, 1)
})
test('a tool written straight into the page: only the fuller reading sees it, and says that it runs too early', async () => {
  const f = fakeSupabase({}); f.web = u => (u.host === 'x.test' ? { status: 200, body: `<script>fbq('init','123456789012345')</script><script src="https://www.googletagmanager.com/gtm.js?id=GTM-ABCDEF"></script><script data-gtm="GTM-ROUTER1"></script>` } : u.host === 'www.googletagmanager.com' ? { status: 200, body: 'var data = {"resource": {"version":"1","tags":[]}}' } : null)
  const old = await scanTracking('https://x.test/'), full = await scanWebsite('https://x.test/'), reg = { tags: [] }
  assert.deepEqual(compare(reg, old).map(v => v.key).sort(), ['gtm|GTM-ABCDEF', 'gtm|GTM-ROUTER1']); assert.deepEqual(full.found.filter(x => x.direct).map(x => x.id).sort(), ['123456789012345', 'GTM-ABCDEF']); assert.match(full.found.find(x => x.type === 'meta')!.detail, /before the visitor has agreed/)
})
test('technical messages never reach a person', () => {
  const t = (e: unknown) => plainError(e, 'instead'); assert.equal(t(new Error('The website could not be read.')), 'The website could not be read.')
  for (const e of [new TypeError('fetch failed'), new Error('fetch failed'), new Error('Request had invalid authentication credentials'), Object.assign(new Error('Connection was closed.'), { code: 'X' }), 'x', null]) assert.equal(t(e), 'instead')
})

test('who chose “I’ll do it”, and who got a task, stays that person when somebody else finishes the setup', () => {
  const faulty = { ...looks, forms: { ...looks.forms!, forms: [...looks.forms!.forms, { id: 'bad', name: 'Media', pages: ['/indonesia/media/'], problems: [{ title: 'Wrong country', todo: 'Use the other form.' }] }] } } as Looks, forms = { items: { ...all.forms!.items, 'form:bad': { do: 'self' as const, who: 'f', name: 'Fouzan' } } }, remove = Object.keys(all.cookies!.tools).find(x => all.cookies!.tools[x] === 'remove')!
  const s = { looks: faulty, choices: { ...all, forms }, tasks: { [`tool:${remove}`]: 't1' }, doers: { [`tool:${remove}`]: 'Fouzan' } }, lines = plan(s, now(), 'Lohith').flatMap(l => [...l.changes, ...l.now, ...l.later])
  assert.ok(lines.some(x => x.startsWith('Fouzan looks after: ')), lines.join()); assert.ok(lines.some(x => x.startsWith('Task for Fouzan: remove'))); assert.ok(plan(s, now(), 'Fouzan').flatMap(l => l.later).some(x => x.startsWith('You look after: ')))
  const open = openPoints({ ...s, v: 1, step: 7, startedBy: 'Fouzan', startedAt: '', stamps: {}, launch: { at: '', by: 'Lohith', jobs: [] }, done: { at: '', by: 'Lohith' } } as SetupState, now(), '/x'); assert.ok(open.some(o => o.what.startsWith('Remove ') && o.who.startsWith('Fouzan'))); assert.ok(open.some(o => o.what.startsWith('Correct ') && o.who === 'Fouzan'))
})
