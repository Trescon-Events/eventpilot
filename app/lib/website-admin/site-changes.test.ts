import test from 'node:test'
import assert from 'node:assert/strict'
import { addedThings, amountsIn, cardDone, closest, factsChanged, findChanges, isNewSection, joinCards, lineDiff, linesOf, needsTask, sameAmount, secretsIn, snapOf, stepsFor, unreadable, type Card, type Ctx, type Draft, type Snaps } from './site-changes'

const O = 'https://x.com'
const page = (path: string, body: string, head = '') => snapOf(`<html><head><title>${path} page of the X Summit 2027</title><meta name="description" content="A description of ${path} that is long enough to be shown on Google without being cut off."><meta name="viewport" content="w"><meta property="og:image" content="/a.png"><script src="/consent.js"></script><script>GTM-ABC1234</script>${head}</head><body><nav><a href="/">Home</a></nav><main>${body}</main></body></html>`, { url: O + path, xRobots: null, inSitemap: true, whole: path === '/' })
const site = (o: Record<string, string>): Snaps => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, page(k, v)]))
const P = (t: string) => `<p>${t}</p>`
const ev = { name: 'X Summit 2027', place: 'Grand Hall, Manila', start: '2027-04-13', end: '2027-04-14' }
const ctx = (snaps: Snaps, x: Partial<Ctx> = {}): Ctx => ({ base: '/', origin: O, snaps, now: '2027-01-01T10:00:00Z', event: ev, dead: {}, heavy: {}, lost: [], unsure: 0, formRules: false, wording: {}, numbers: [], guard: true, forms: {}, unread: [], redirect: null, console: null, ...x })
const card = (d: Draft, said: Card['said'] = {}): Card => ({ ...d, id: '1', at: '2027-01-01T09:00:00Z', status: 'open', steps: [], said })
const yes = (...k: string[]) => Object.fromEntries(k.map(x => [x.split('=')[0], { value: x.split('=')[1] ?? 'yes', by: 'T', at: '' }]))
const step = (c: Card, x: Ctx, key: string) => stepsFor(c, x).find(s => s.key === key)

const HOME = '<h1>X</h1><h2>About</h2><p>13-14 April 2027 at Grand Hall, Manila</p><a href="/tickets/">Tickets</a>'
const TICKETS = '<h1>Tickets</h1><h2>Passes</h2><p>Delegate pass USD 500</p>'
const base = { '/': HOME, '/tickets/': TICKETS, '/faq/': '<h2>FAQ</h2><p>A pass costs $500 per person.</p>' }

test('the same website is no change, and moving a line is none either', () => {
  assert.deepEqual(findChanges(site(base), site(base), [], ev, '/'), [])
  assert.deepEqual(lineDiff(['a', 'b', 'b'], ['b', 'a', 'b']), { added: [], removed: [] })
  assert.deepEqual(linesOf('<body><nav><p>Menu</p></nav><main><p>One<b> two</b></p><ul><li>3</li></ul></main><footer>F</footer></body>'), ['One two', '3'])
  assert.deepEqual(linesOf('<body><nav><p>Menu</p></nav><main><p>One</p></main><footer>F</footer></body>', true), ['Menu', 'One', 'F'])
})
test('a small text change is one small card that closes by itself', () => {
  const now = site({ ...base, '/': HOME.replace('About', 'About us') }), d = findChanges(site(base), now, [], ev, '/')
  assert.deepEqual(d.map(x => x.kind), ['small'])
  assert.equal(cardDone(stepsFor(card(d[0]), ctx(now))), true)
  assert.equal(cardDone(stepsFor(card(d[0]), ctx(now, { wording: { '/': [{ rule: 'r', message: 'No', match: 'x' }] } }))), false)
})
test('a new section needs the Google text and a look, a new person on a long list does not', () => {
  const now = site({ ...base, '/': HOME + '<h2>Workshops</h2><p>Hands-on sessions.</p>' }), d = findChanges(site(base), now, [], ev, '/')
  assert.equal(d[0].title, 'New section on the home page'); assert.match(d[0].what[0], /Workshops/)
  const c = card(d[0]); assert.deepEqual(stepsFor(c, ctx(now)).filter(s => s.state === 'todo').map(s => s.key), ['meta', 'look'])
  c.said = yes('meta', 'look'); assert.equal(cardDone(stepsFor(c, ctx(now))), true)
  const many = Array.from({ length: 40 }, (_, i) => `<h2>Person ${i}</h2>`).join(''), a = page('/speakers/', many), b = page('/speakers/', many + '<h2>Person 41</h2>')
  assert.equal(isNewSection(a, b, lineDiff(a.lines, b.lines)), null)
  const r = page('/t/', '<h2>Old name</h2>'), q = page('/t/', '<h2>New name</h2>'); assert.equal(isNewSection(r, q, lineDiff(r.lines, q.lines)), null)     // a renamed heading
})
test('a price change finds the old price on the other pages, however it is written', () => {
  assert.equal(sameAmount('USD 1,200'), sameAmount('$1,200.00')); assert.equal(sameAmount('US$ 500'), sameAmount('500 USD')); assert.notEqual(sameAmount('AED 500'), sameAmount('USD 500')); assert.notEqual(sameAmount('$5M'), sameAmount('$5'))
  assert.deepEqual([...amountsIn(['From ₱ 2,500 or 300 speakers']).keys()], ['PHP2500'])
  const now = site({ ...base, '/tickets/': TICKETS.replace('500', '650') }), d = findChanges(site(base), now, [], ev, '/'), f = d.find(x => x.kind === 'fact')!
  assert.deepEqual(f.facts, [{ type: 'amount', from: 'USD 500', to: 'USD 650', page: '/tickets/' }])
  const c = card(f, yes('right')); assert.deepEqual(step(c, ctx(now), 'places')!.items.map(i => i.text), ['/faq/ still shows USD 500.'])
  const fixed = site({ ...base, '/tickets/': TICKETS.replace('500', '650'), '/faq/': '<h2>FAQ</h2><p>A pass costs $650 per person.</p>' }); assert.equal(cardDone(stepsFor(c, ctx(fixed))), true)
  assert.equal(findChanges(site(base), fixed, [], ev, '/').find(x => x.kind === 'fact')!.facts!.length, 1)      // both pages at once, written differently: one change
  c.said['fine:old:amount:USD 500:/faq/'] = { value: 'yes', by: 'T', at: '' }; assert.equal(cardDone(stepsFor(c, ctx(now))), true)
})
test('a date change is compared with the event in EventPilot, an article date is not a change of the event', () => {
  const now = site({ ...base, '/': HOME.replace('13-14 April 2027', '20-21 April 2027') }), f = findChanges(site(base), now, [], ev, '/').find(x => x.kind === 'fact')!
  assert.equal(f.facts![0].type, 'date'); assert.match(step(card(f), ctx(now), 'event')!.items[0].text, /2027-04-13 to 2027-04-14/)
  assert.equal(step(card(f), ctx(now, { event: { ...ev, start: '2027-04-20', end: '2027-04-21' } }), 'event')!.items.length, 0)
  const a = page('/news/', P('Published 3 March 2027')), b = page('/news/', P('Published 5 March 2027')); assert.deepEqual(factsChanged(a, b, lineDiff(a.lines, b.lines), ev, false), [])
})
test('a new page: every step, and what "keep it off Google" asks for', () => {
  const now = { ...site(base), '/workshops/': snapOf('<html><head></head><body><main><h1>Workshops</h1><img src="/x.jpg"><p>Words</p></main></body></html>', { url: `${O}/workshops/`, xRobots: null, inSitemap: false }) }, d = findChanges(site(base), now, [], ev, '/')
  assert.deepEqual(d.map(x => x.title), ['New page: /workshops/'])
  const c = card(d[0]), all = stepsFor(c, ctx(now)); assert.deepEqual(all.map(s => s.key), ['google', 'meta', 'words', 'parts', 'setup', 'safety', 'look'])
  assert.deepEqual(all.find(s => s.key === 'setup')!.items.map(i => i.id), ['gtm', 'consent', 'viewport', 'og'])
  c.said = yes('google=show'); assert.deepEqual(step(c, ctx(now), 'google')!.items.map(i => i.id), ['sitemap', 'linked'])
  c.said = yes('google=hide'); assert.deepEqual(step(c, ctx(now), 'google')!.items.map(i => i.id), ['hide']); assert.equal(step(c, ctx(now), 'meta'), undefined)
  const good = site({ ...base, '/': HOME + '<a href="/workshops/">W</a>', '/workshops/': '<h1>Workshops</h1><p>Words</p>' }); c.said = yes('google=show', 'meta', 'look'); assert.equal(cardDone(stepsFor(c, ctx(good))), true)
})
test('a small edit with a form, an outside script or a download still gets a security check', () => {
  const ID = '9f45651a-c3a3-4b47-b5af-5c9ba329a855', now = { ...site(base), '/faq/': page('/faq/', `${base['/faq/']}<a href="/plan.pdf">Plan</a><iframe src="https://www.youtube.com/embed/1"></iframe>`, `<script src="https://cdn.odd.io/a.js"></script><script>hbspt.forms.create({formId:"${ID}"})</script>`) }
  const d = findChanges(site(base), now, [], ev, '/'), c = card(d.find(x => x.kind === 'added')!), s = step(c, ctx(now), 'safety')!
  assert.deepEqual(s.items.map(i => [i.id.split(':')[0], !!i.approver]), [['form', false], ['host', true], ['file', false]])      // YouTube is trusted
  assert.deepEqual(addedThings(now, now), [])
  assert.match(step(c, ctx(now, { forms: { [ID]: { name: 'Enquiry', problems: ['No consent tick'] } } }), 'safety')!.items[0].text, /No consent tick/)
})
test('risky things: passwords, card numbers, strange form targets and visible keys; the key itself is never kept', () => {
  const key = 'pat-na1-' + '0'.repeat(36), s = page('/p/', `<form action="https://evil.test/x"><input type="password"><input name="card_number"></form><img src="http://x.com/a.png"><script>k="${key}"</script>`)
  assert.deepEqual([...s.danger].sort(), ['card', 'formto:evil.test', 'http', 'password', 'secret:a HubSpot key']); assert.ok(!JSON.stringify(s).includes(key)); assert.deepEqual(secretsIn('AIzaSyA-public'), [])
  const c = card({ kind: 'added', title: '', pages: ['/p/'], what: [], adds: addedThings({}, { '/p/': s }) }, yes('fine:danger:secret:a HubSpot key')), i = step(c, ctx({ '/p/': s }), 'safety')!.items.find(x => x.id.includes('secret'))!
  assert.equal(i.fixed, true)
})
test('a removed page: where should people go, and who still links to it', () => {
  const was = site({ ...base, '/old/': '<h1>Old</h1><p>A sentence that is long enough to recognise.</p>', '/faq/': base['/faq/'] + '<a href="/old/">x</a>' }), now = { ...was }; delete now['/old/']
  now['/new-name/'] = page('/new-name/', '<h1>New</h1><p>A sentence that is long enough to recognise.</p>')
  const d = findChanges(was, now, [{ key: '/old/', movedTo: null }], ev, '/').find(x => x.kind === 'gone')!, c = card(d)
  assert.equal(closest(d.lines!, '/old/', now), '/new-name/')
  assert.deepEqual(step(c, ctx(now), 'inbound')!.items.map(i => i.text), ['/faq/ links to /old/.'])
  c.said = yes('gone=moved'); assert.equal(step(c, ctx(now, { redirect: 'missing' }), 'gone')!.state, 'todo'); assert.equal(step(c, ctx(now, { redirect: 'works' }), 'gone')!.state, 'ok')
  c.said = yes('gone=ended'); assert.equal(step(c, ctx(now, { redirect: 'missing' }), 'gone')!.state, 'ok')
  assert.equal(stepsFor(c, ctx(was))[0].key, 'back')
})
test('a page that turns itself off for Google is noticed', () => {
  const now = { ...site(base), '/faq/': page('/faq/', base['/faq/'], '<meta name="robots" content="noindex">') }, d = findChanges(site(base), now, [], ev, '/')
  assert.match(step(card(d[0]), ctx(now), 'hidden')!.items[0].text, /not to show it/)
})
test('a large update is one card, a page that did not answer is never passed, and tasks wait three days', () => {
  const big = { ...site(base), ...site(Object.fromEntries(Array.from({ length: 14 }, (_, i) => [`/n${i}/`, P('x')]))) }
  assert.deepEqual(findChanges(site(base), big, [], ev, '/').map(d => d.kind), ['big'])
  const c = card({ kind: 'small', title: '', pages: ['/faq/'], what: [] }); assert.equal(cardDone(stepsFor(c, ctx(site(base), { unread: ['/faq/'] }))), false)
  const at = Date.parse(c.at); assert.equal(needsTask(c, at + 2.9 * 864e5), false); assert.equal(needsTask(c, at + 3 * 864e5), true); assert.equal(needsTask({ ...c, taskId: 't' }, at + 9 * 864e5), false)
  assert.equal(unreadable(site(base)), true); assert.equal(unreadable(site({ '/': P('word '.repeat(40)) })), false)
})

test('the old date is also found in Google texts and in the hidden event details; a new event name is noticed', () => {
  const ld = '<script type="application/ld+json">{"@type":"Event","name":"X","startDate":"2027-04-13","endDate":"2027-04-14"}</script>', was = { ...site(base), '/': snapOf(`<title>X Summit 2027</title><meta name="description" content="Join us on 13-14 April 2027">${ld}<body>${HOME}</body>`, { url: `${O}/`, xRobots: null, inSitemap: true, whole: true }) }
  const now = { ...was, '/': snapOf(`<title>Y Forum 2027</title><meta name="description" content="Join us on 13-14 April 2027">${ld}<body>${HOME.replace('13-14', '20-21')}</body>`, { url: `${O}/`, xRobots: null, inSitemap: true, whole: true }) }
  const f = findChanges(was, now, [], ev, '/').find(x => x.kind === 'fact')!; assert.deepEqual(f.facts!.map(x => x.type), ['date', 'name'])
  assert.deepEqual(step(card(f), ctx(now), 'places')!.items.map(i => i.id.split(':').pop()), ['google', 'details', 'google', 'google'])      // the date on the home page, the old name in two other titles
})
test('pictures and videos: new ones are noticed however they are placed, missing and unanswered ones are never passed', () => {
  const now = site({ ...base, '/faq/': base['/faq/'] + '<video poster="/p.webp"><source data-src="/film.mp4"></video><img srcset="/s.jpg?v=2 480w, /l.jpg 900w" alt="Hall"><div style="background-image: url(&quot;/bg.jpg&quot;)"></div><iframe src="https://www.youtube.com/embed/abc"></iframe><img src="/noalt.jpg">' })
  assert.deepEqual([...now['/faq/'].imgs].sort(), ['/bg.jpg', '/film.mp4', '/l.jpg', '/noalt.jpg', '/p.webp', '/s.jpg?v=2']); assert.deepEqual(now['/faq/'].media, ['https://www.youtube.com/embed/abc'])
  const d = findChanges(site(base), now, [], ev, '/').find(x => x.kind === 'small')!; assert.match(d.what[0], /7 pictures or videos added/)
  const ids = (x: Partial<Ctx>) => step(card(d), ctx(now, x), 'parts')!.items.map(i => i.id.split(':')[0]); assert.deepEqual(ids({}), ['alt']); assert.deepEqual(ids({ lost: ['/film.mp4'], unsure: 2 }), ['lost', 'alt', 'unsure'])
})
test('a published title counts only once the website shows it', () => {
  const now = site({ ...base, '/': HOME + '<h2>Workshops</h2>' }), c = card(findChanges(site(base), now, [], ev, '/')[0], yes('meta', 'look')); c.meta = { title: 'A new title for the home page', description: now['/'].description, at: '2027-01-01T09:55:00Z' }
  assert.deepEqual(step(c, ctx(now), 'meta')!.items.map(i => [i.id, i.fixed]), [['wait', true]])
  assert.equal(step(c, ctx({ ...now, '/': { ...now['/'], title: 'A new title for the home page | X' } }), 'meta')!.state, 'ok')
})
test('a form that could not be compared is said so', () => {
  const c = card({ kind: 'added', title: '', pages: ['/'], what: [], adds: [{ type: 'form', id: 'f1', page: '', count: 0 }] })
  assert.deepEqual(step(c, ctx(site(base), { formRules: true }), 'safety')!.items.map(i => i.id), ['formask:f1', 'form:f1']); assert.match(step(c, ctx(site(base)), 'safety')!.items[0].fix, /cannot compare the consent texts/)
})

let n = 0
const make = (d: Draft): Card => ({ ...d, id: String(++n), at: '', status: 'open', steps: [], said: {} })
const fact = (from: string, to: string, page = '/t/'): Draft => ({ kind: 'fact', title: 'x', pages: [page], what: [`${from} ${to}`], facts: [{ type: 'amount', from, to, page }] })
const answered = (d: Draft) => ({ ...make(d), said: { right: { value: 'yes', by: 'T', at: '' } } })

test('correcting the old price on another page is not a second price change', () => {
  const c = answered(fact('USD 500', 'USD 650')), r = joinCards([c], [fact('$500', '$650', '/faq/')], [], make)
  assert.equal(r.fresh.length, 0); assert.equal(c.facts!.length, 1); assert.ok(c.said.right)
})
test('another new price asks again, and the old one put back closes the card', () => {
  const c = answered(fact('USD 500', 'USD 650')); joinCards([c], [fact('USD 650', 'USD 700')], [], make)
  assert.deepEqual(c.facts!.map(f => [f.from, f.to]), [['USD 500', 'USD 700'], ['USD 650', 'USD 700']]); assert.equal(c.said.right, undefined)
  const d = make(fact('USD 500', 'USD 650')); joinCards([d], [fact('USD 650', 'USD 500')], [], make); assert.equal(d.status, 'done')
})
test('a page with an open card keeps that one card', () => {
  const c = make({ kind: 'new', title: '', pages: ['/a/'], what: [] }), small: Draft = { kind: 'small', title: '', pages: ['/a/'], what: ['x'], lines: ['new line'] }
  assert.equal(joinCards([c], [small], [], make).fresh.length, 0); assert.deepEqual(c.lines, ['new line'])
  c.said = yes('look', 'meta'); joinCards([c], [small], [], make); assert.deepEqual(Object.keys(c.said), ['meta'])      // changed after somebody looked: look again
  assert.equal(joinCards([c], [{ kind: 'gone', title: '', pages: ['/a/'], what: [] }], [{ key: '/a/', movedTo: null }], make).fresh.length, 0); assert.equal(c.status, 'done')      // never finished, taken off again
  const g = make({ kind: 'gone', title: '', pages: ['/b/'], what: [] }); assert.equal(joinCards([g], [{ kind: 'new', title: '', pages: ['/b/'], what: [] }], [], make).fresh.length, 0)     // it is back: its own card says so
})
