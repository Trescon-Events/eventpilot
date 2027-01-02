import { test } from 'node:test'
import assert from 'node:assert/strict'
import { NextRequest } from 'next/server'
import { DELETE, GET, POST } from '@/app/api/events/website-admin/code-access/route'
import { encodeSession } from '@/app/lib/access/session'
import { encryptToken } from '@/app/lib/security/token-crypto'
import { fakeSupabase } from './testing/fake-supabase'
import { isWebsiteRepo, readChanges, readShow, rowsOf, type CodeView } from './website-code'
import rules from './website-code-rules.json'
import { checkCodeChanges, checkCodeLock, MISSED, whereIsCode } from './website-code-store'

/* A simulated Worker (show, give, take), a simulated Cloudflare with its projects, and the websites they publish. Nothing outside is reached. */
Object.assign(process.env, { SESSION_SECRET: 'unit-test', OAUTH_TOKEN_ENCRYPTION_KEY: 'a'.repeat(64) })
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`, IDN = id(4), HOME = id(1), LOHITH = id(11), FOUZAN = id(12), EDITOR = id(13), STRANGER = id(14), ADMIN = id(15), SER = 'a5fd908f-8750-4a5f-9760-48fe290a17ad'
const page = (x: string) => `<html><head><title>${x}</title><script src="/${x}/app-${x}.js"></script></head></html>`, WORKER = 'https://worker.test/'
type Acc = { login: string; level: string }
function world(more: { give?: boolean } = {}) {
  MISSED.clear()
  Object.assign(process.env, { WEBSITE_CODE_URL: WORKER, WEBSITE_CODE_KEY: 'k'.repeat(40), WEBSITE_CODE_GIVE: more.give === false ? 'off' : 'on' })
  const f = fakeSupabase({
    events: [{ id: IDN, name: 'World AI Show Indonesia 2027', staff_portal_series_id: SER }, { id: HOME, name: 'World AI Show', staff_portal_series_id: SER }],
    event_sites: [{ id: 's1', event_id: HOME, live_url: 'https://worldaishow.com/' }, { id: 's4', event_id: IDN, live_url: 'https://worldaishow.com/indonesia/' }],
    staff_members: [[LOHITH, 'Lohith'], [FOUZAN, 'Fouzan'], [EDITOR, 'Editor'], [STRANGER, 'Stranger'], [ADMIN, 'Madhu']].map(([x, name]) => ({ id: x, name, email: name === 'Madhu' ? 'md@tresconglobal.com' : `${name}@example.test`, access_enabled: true, job_level: null })),
    module_access: [{ staff_id: EDITOR, module_key: 'website-admin', tier: 'user' }], website_admin_approvers: [LOHITH, FOUZAN].flatMap(s => [HOME, IDN].map(e => ({ id: `${s}${e}`, event_id: e, staff_id: s }))), website_admin_recipients: [{ id: 'r', event_id: IDN, staff_id: FOUZAN }],
    website_admin_audit: [], website_content_state: [], website_versions: [], notifications: [], global_integration_secrets: [{ id: 'cloudflare_pages_read_trescon', encrypted_value: encryptToken('cf') }],
  })
  const project = (name: string, n: number, repo: string, owner = 'Trescon-Events') => ({ name, canonical_deployment: { url: `https://0000000${n}.${name}.pages.dev` }, source: { type: 'github', config: { owner, repo_name: repo, production_branch: 'main' } } })
  const web: Record<string, string> = { 'https://worldaishow.com/indonesia/': page('indonesia'), 'https://00000001.wais-indonesia.pages.dev/': page('indonesia').replace('<title>indonesia', '<title>Another title'), 'https://00000002.wais-malaysia.pages.dev/': page('malaysia') }
  const cf = { status: 200, list: [project('wais-indonesia', 1, 'worldaishow-indonesia'), project('wais-malaysia', 2, 'worldaishow-malaysia')] as object[] }
  const gh = { private: true, locked: false, branch: 'main', passSeen: true, accounts: [{ login: 'khalifa-branding', level: 'view' }, { login: 'Bclohith', level: 'full' }, { login: 'tresconevents', level: 'full' }, { login: 'somebody-new', level: 'edit' }] as Acc[], invited: [] as (Acc & { at: string; expired: boolean })[] }
  const changed = { old: false, head: 'h1', complete: true, found: [] as object[] }
  const w = { mode: 'ok' as 'ok' | 'silent' | 'wrong key' | 'odd' | 'not_locked' | 'github' | 'gives, then silence', asked: [] as Record<string, string>[], auth: '' }, inner = globalThis.fetch, json = (x: unknown, status = 200) => new Response(JSON.stringify(x), { status })
  globalThis.fetch = (async (i: RequestInfo | URL, n?: RequestInit) => {
    const url = String(i instanceof Request ? i.url : i)
    if (url.startsWith('https://api.cloudflare.com/')) return json({ result: cf.list, result_info: { total_pages: 1 } }, cf.status)
    if (url in web) return Object.defineProperty(new Response(web[url]), 'url', { value: url })
    if (url !== WORKER) return inner(i as never, n)
    const b = JSON.parse(String(n?.body)); w.asked.push(b); w.auth = String((n?.headers as Record<string, string>).Authorization)
    if (w.mode === 'silent') throw new Error('timeout'); if (w.mode === 'wrong key') return json({ error: 'no' }, 401); if (w.mode === 'odd') return json({ ok: true, private: true, accounts: [], invited: [], locked: false })
    if (b.op === 'show') return json({ ok: true, ...gh })
    if (b.op === 'changes') return changed.old ? json({ ok: false, code: 'not_allowed', text: 'Unknown request.' }, 400) : json({ ok: true, head: changed.head, complete: changed.complete, found: changed.found })
    if (b.op === 'give' && (w.mode === 'not_locked' || w.mode === 'github')) return json({ ok: false, code: w.mode, text: 'internal text' })
    gh.invited = gh.invited.filter(x => x.login !== 'trescon-marketing'); const had = gh.accounts.find(x => x.login === 'trescon-marketing')
    if (b.op === 'take') { gh.accounts = gh.accounts.filter(x => x !== had); return json({ ok: true }) }
    if (b.level === 'edit') gh.locked = true
    if (had) had.level = b.level; else gh.invited.push({ login: 'trescon-marketing', level: b.level, at: '2027-01-02T00:00:00Z', expired: false })
    if (w.mode === 'gives, then silence') { w.mode = 'ok'; throw new Error('timeout') }
    return json({ ok: true, state: had ? 'given' : 'invited', locked: gh.locked })
  }) as typeof fetch
  return { f, cf, gh, w, web, changed, project, audit: () => f.db.website_admin_audit.map(a => a.action) }
}
const call = async (fn: typeof GET, who: string, body?: object, extra = '') => { const r = await fn(new NextRequest(`http://localhost/x?event_id=${IDN}${extra}`, { method: fn === GET ? 'GET' : fn === POST ? 'POST' : 'DELETE', headers: { cookie: `tcs_session=${encodeSession({ sid: who, adm: who === ADMIN })}` }, ...(body ? { body: JSON.stringify(body) } : {}) })); return { status: r.status, data: await r.json() as CodeView & { error: string; message: string } } }
const words = (v: CodeView) => v.access!.rows.map(r => `${r.who}: ${r.state}`), writes = (w: { asked: Record<string, string>[] }) => w.asked.filter(a => a.op !== 'show')

test('only repositories of websites', () => {
  for (const ok of ['worldaishow-indonesia', 'worldaishow-series', 'worldaishow-mumbai-2027']) assert.ok(isWebsiteRepo(ok), ok)
  for (const no of ['eventpilot', 'worldaishow-router', 'worldaishow-', 'worldaishow', 'worldaishow-legacy', 'worldaishow-indonesia2026-php-source', 'finance2045', 'WorldAIShow-x', 'worldaishow-a/../eventpilot', 'worldaishow-dubai-Sovereign-AI-Cloud', 'x-worldaishow-india', '']) assert.ok(!isWebsiteRepo(no), no)
})
test('the protected list fits into GitHub and covers what matters, also files that do not exist yet; daily files stay free', () => {
  const all = rules.protected.flatMap(p => p.paths); assert.ok(all.length <= 200 && all.every(p => p.length <= 200)); assert.equal(new Set(all).size, all.length)
  const rx = all.map(p => new RegExp(`^${p.replace(/[.+^${}()|]/g, '\\$&').replace(/\*\*\/\*$/, '\u0001').replace(/\*\*\//g, '\u0002').replace(/\*/g, '[^/]*').replace(/\u0001/g, '.+').replace(/\u0002/g, '(?:.*/)?')}$`)), caught = (f: string) => rx.some(r => r.test(f))
  for (const f of ['next.config.ts', 'src/app/layout.tsx', 'app/layout.js', 'src/app/agenda/template.tsx', 'src/instrumentation-client.ts', 'instrumentation.ts', 'middleware.ts', 'src/proxy.ts', 'src/app/api/x/route.ts', 'pages/_document.tsx', 'functions/a/b.js', 'public/_worker.js', 'public/_headers', 'public/_redirects', 'wrangler.toml', 'scripts/a.mjs', 'package.json', 'package-lock.json', '.npmrc', '.env.production', 'tsconfig.json', 'postcss.config.mjs', '.github/workflows/x.yml', 'src/app/components/HubspotForm.tsx', 'AGENTS.md', 'GEMINI.md', 'CLAUDE.md', 'zz/next.config.ts', 'zz/scripts/a.mjs', '.postcssrc.json', 'public/robots.txt', 'public/a/b.html', 'public/tag.js', 'src/app/privacy-policy/page.tsx', 'src/components/CookieConsent.tsx']) assert.ok(caught(f), f)
  for (const f of ['HANDOFF.md', 'src/app/page.tsx', 'src/app/agenda/page.tsx', 'src/app/speakers/data.ts', 'src/app/components/sections/Header.tsx', 'src/app/globals.css', 'public/images/agenda/Policy.webp', 'public/assets/media/analytics-insight.png', 'src/app/components/GlobalPopup.tsx', 'src/data/x.json', 'public/images/layout.png', 'public/images/template.pdf', 'src/app/articles/data.ts']) assert.ok(!caught(f), f)
})
test('an answer that is not complete is no answer', () => {
  const good = { ok: true, private: true, locked: true, accounts: [{ login: 'a', level: 'full' }], invited: [] }; assert.ok(readShow(good)); assert.equal(readShow({ ...good, private: false })!.locked, false, 'public code is never locked')
  for (const bad of [null, {}, { ...good, ok: false }, { ...good, accounts: [] }, { ...good, accounts: [{ login: 'a', level: 'write' }] }, { ...good, locked: undefined }, { ...good, private: 'yes' }, { ...good, invited: null }]) assert.equal(readShow(bad), null)
})
test('everybody who can open the website sees where the code is and who has access, in plain names; strangers see nothing', async () => {
  for (const who of [LOHITH, FOUZAN, EDITOR, ADMIN]) { const { w } = world(), { status, data } = await call(GET, who); assert.equal(status, 200); assert.deepEqual(data.repo, { name: 'worldaishow-indonesia', url: 'https://github.com/Trescon-Events/worldaishow-indonesia', branch: 'main' }); assert.deepEqual(words(data), ['Company account: full', 'Lohith: full', 'somebody-new: edit', 'Branding team: view', 'Shared account of the marketing managers: none']); assert.equal(data.can, who !== EDITOR); assert.equal(data.owner, 'Madhu'); assert.equal(w.auth, `Bearer ${'k'.repeat(40)}`) }
  world(); assert.equal((await call(GET, STRANGER)).status, 403)
})
test('the key is never part of an answer', async () => { world(); assert.ok(!JSON.stringify((await call(GET, ADMIN)).data).includes('kkkk')) })
test('where the code is: certain or not found, never guessed', async () => {
  const url = 'https://worldaishow.com/indonesia/', at = async (f: (x: ReturnType<typeof world>) => void) => { const x = world(); f(x); return (await whereIsCode(IDN, url)).state }
  assert.equal(await at(() => {}), 'found'); assert.equal(await at(x => { x.cf.list.push(x.project('copy', 3, 'worldaishow-copyof')); x.web['https://00000003.copy.pages.dev/'] = page('indonesia') }), 'unknown', 'two look the same')
  assert.equal(await at(x => { x.cf.list[0] = x.project('wais-indonesia', 1, 'eventpilot') }), 'name'); assert.equal(await at(x => { x.cf.list[0] = x.project('wais-indonesia', 1, 'worldaishow-indonesia', 'somebody') }), 'unknown'); assert.equal(await at(x => { Object.assign(x.cf.list[0], { source: null }) }), 'unknown', 'not connected to GitHub')
  assert.equal(await at(x => { x.f.db.website_content_state.push({ event_id: HOME, path: '__code__', content_hash: 'worldaishow-indonesia', findings: {}, checked_at: '' }) }), 'unknown', 'already the code of another website')
  assert.equal(await at(x => { x.web[url] = ''; const inner = globalThis.fetch; globalThis.fetch = (async (i: RequestInfo | URL, n?: RequestInit) => (String(i) === url ? Object.defineProperty(new Response(page('indonesia')), 'url', { value: 'https://worldaishow.com/jakarta/' }) : inner(i as never, n))) as typeof fetch }), 'unknown', 'the address leads to another website')
  assert.equal(await at(x => { x.cf.status = 500 }), 'unread'); assert.equal(await at(x => { delete x.web[url] }), 'unread'); assert.equal(await at(x => { delete x.web['https://00000001.wais-indonesia.pages.dev/'] }), 'unknown'); assert.equal(await at(x => { x.f.db.global_integration_secrets = [] }), 'unread')
})
test('it is kept with the website; while a new version is published it is still shown, but nothing is changed on that basis', async () => {
  const x = world(); await call(GET, LOHITH); const row = x.f.db.website_content_state.find(r => r.path === '__code__')!; assert.equal(row.content_hash, 'worldaishow-indonesia')
  x.web['https://worldaishow.com/indonesia/'] = page('new'); row.checked_at = new Date(Date.now() - 2 * 86_400_000).toISOString(); assert.equal((await call(GET, LOHITH)).data.repo?.name, 'worldaishow-indonesia')
  const r = await call(POST, LOHITH, { level: 'edit' }); assert.equal(r.status, 503); assert.equal(writes(x.w).length, 0); row.checked_at = new Date(Date.now() - 9 * 86_400_000).toISOString(); assert.equal((await call(GET, LOHITH)).data.where, 'unknown'); assert.ok(!x.f.db.website_content_state.some(r => r.path === '__code__'))
})
test('not connected, a wrong key, silence or half an answer: said as such, never "no access"', async () => {
  for (const [mode, why] of [['silent', 'unread'], ['wrong key', 'key'], ['odd', 'unread']] as const) { const x = world(); x.w.mode = mode; const { data } = await call(GET, LOHITH); assert.equal(data.why, why); assert.equal(data.access, null); assert.equal(data.repo?.name, 'worldaishow-indonesia'); assert.ok((await call(POST, LOHITH, { level: 'edit' })).status >= 500); assert.equal(writes(x.w).length, 0) }
  { const x = world(); process.env.WEBSITE_CODE_KEY = ''; const { data } = await call(GET, EDITOR); assert.equal(data.why, 'off'); assert.equal(data.repo?.name, 'worldaishow-indonesia'); assert.equal(x.w.asked.length, 0) }
})
test('both approvers can give access, only to the shared account, and it is in the activity log', async () => {
  for (const who of [LOHITH, FOUZAN]) { const x = world(), r = await call(POST, who, { level: 'edit' }); assert.equal(r.status, 200, r.data.error); assert.match(r.data.message, /Invitation sent to mktg-github/); assert.deepEqual(writes(x.w), [{ op: 'give', repo: 'worldaishow-indonesia', level: 'edit' }]); assert.deepEqual(x.audit(), ['code_access_started', 'code_access_set']); const v = (await call(GET, who)).data; assert.equal(v.access!.rows.at(-1)!.state, 'invited'); assert.equal(v.access!.locked, true); assert.equal((await call(POST, who, { level: 'edit' })).status, 409, 'not invited twice') }
})
test('an editor sees but cannot change; a name, another repository or another level is refused; the switch turns everything off', async () => {
  const x = world(); assert.equal((await call(POST, EDITOR, { level: 'edit' })).status, 403); assert.equal((await call(DELETE, EDITOR)).status, 403); assert.equal((await call(POST, STRANGER, { level: 'edit' })).status, 403)
  for (const b of [{ level: 'edit', github_username: 'evil' }, { level: 'edit', repo: 'eventpilot' }, { level: 'admin' }, { github_username: 'evil', level: 'view' }]) assert.equal((await call(POST, ADMIN, b)).status, 400); assert.equal((await call(DELETE, ADMIN, undefined, '&github_username=Bclohith')).status, 400); assert.equal(writes(x.w).length, 0)
  const y = world({ give: false }); for (const fn of [POST, DELETE]) { const r = await call(fn, ADMIN, fn === POST ? { level: 'edit' } : undefined); assert.equal(r.status, 403); assert.match(r.data.error, /not switched on/) } assert.equal(writes(y.w).length, 0); assert.equal((await call(GET, LOHITH)).data.give, false)
})
test('public code: nobody gets the right to edit, viewing is possible', async () => {
  const x = world(); x.gh.private = false; const r = await call(POST, LOHITH, { level: 'edit' }); assert.equal(r.status, 409); assert.match(r.data.error, /public on the internet/); assert.equal(writes(x.w).length, 0); assert.equal((await call(POST, LOHITH, { level: 'view' })).status, 200)
})
test('when the parts cannot be locked, nothing is given, in plain words', async () => {
  for (const [mode, text] of [['not_locked', /could not be locked, so no access was given/], ['github', /GitHub refused/]] as const) { const x = world(); x.w.mode = mode; const r = await call(POST, LOHITH, { level: 'edit' }); assert.equal(r.status, 409); assert.match(r.data.error, text); assert.ok(!/internal/.test(r.data.error)); assert.deepEqual(x.audit(), ['code_access_started', 'code_access_refused']) }
})
test('without the activity log nothing happens; an answer that got lost is found out by looking again', async () => {
  const x = world(); x.f.fail('website_admin_audit'); assert.equal((await call(POST, LOHITH, { level: 'edit' })).status, 500); assert.equal(writes(x.w).length, 0)
  const y = world(); y.w.mode = 'gives, then silence'; const r = await call(POST, LOHITH, { level: 'edit' }); assert.equal(r.status, 200, r.data.error); assert.equal(writes(y.w).length, 1)
})
test('taking it away: the access or the invitation of the shared account; full access is never touched', async () => {
  const x = world(); assert.equal((await call(DELETE, LOHITH)).status, 409); x.gh.accounts.push({ login: 'trescon-marketing', level: 'edit' }); assert.equal((await call(DELETE, LOHITH)).status, 200); assert.deepEqual(writes(x.w), [{ op: 'take', repo: 'worldaishow-indonesia' }]); assert.equal(x.gh.accounts.length, 4)
  const y = world(); y.gh.accounts.push({ login: 'Trescon-Marketing', level: 'full' }); assert.equal((await call(DELETE, LOHITH)).status, 409); assert.equal(writes(y.w).length, 0)
})
test('an invitation nobody accepted is shown as expired', () => { const r = rowsOf({ private: true, locked: true, branch: 'main', passSeen: true, accounts: [{ login: 'Bclohith', level: 'full' }], invited: [{ login: 'trescon-marketing', level: 'edit', at: null, expired: true }] }); assert.deepEqual(r.map(x => x.state), ['full', 'expired']) })
test('daily check: told once a week while the shared account can edit and nothing is locked; silence is no alarm', async () => {
  const x = world(), run = () => checkCodeLock(IDN, 'https://ep.test'); assert.match(await run(), /cannot edit/); x.gh.accounts.push({ login: 'trescon-marketing', level: 'edit' }); x.w.mode = 'silent'; assert.match(await run(), /skipped/); x.w.mode = 'ok'
  assert.match(await run(), /1 told/); assert.match(await run(), /already told/); const row = x.f.db.website_content_state.find(r => r.path === '__code_lock__')!; row.checked_at = new Date(Date.now() - 7 * 86_400_000).toISOString(); assert.match(await run(), /1 told/)
  x.gh.locked = true; assert.equal(await run(), 'locked'); assert.ok(!x.f.db.website_content_state.some(r => r.path === '__code_lock__')); assert.equal((await call(GET, LOHITH)).data.access!.open, false)
})
test('a search without a result is not repeated with every look at the page, only when somebody asks for it', async () => {
  const x = world(); x.cf.list = []; assert.equal((await call(GET, LOHITH)).data.where, 'unknown'); x.cf.list = [x.project('wais-indonesia', 1, 'worldaishow-indonesia')]; assert.equal((await call(GET, LOHITH)).data.where, 'unknown'); assert.equal((await call(GET, LOHITH, undefined, '&again=1')).data.where, 'found'); assert.equal((await call(GET, LOHITH)).data.where, 'found')
  const y = world(); y.cf.list = [y.project('wais-indonesia', 1, 'World-AI-Show-Indonesia')]; const { data } = await call(GET, LOHITH); assert.equal(data.where, 'name'); assert.equal(data.named, 'World-AI-Show-Indonesia'); assert.equal(y.w.asked.length, 0)
})
test('a lock on another branch than the live one counts as no lock; a lock nobody could check fully says so', async () => {
  const x = world(); Object.assign(x.gh, { locked: true, branch: 'old' }); assert.equal((await call(GET, LOHITH)).data.access!.locked, false); Object.assign(x.gh, { branch: 'main', passSeen: false }); const { data } = await call(GET, LOHITH); assert.equal(data.access!.locked, true); assert.equal(data.access!.passSeen, false)
})
test('daily check: protected files that changed without an administrator are told once; an older Worker, silence or half an answer is no "nothing found"', async () => {
  const x = world(), run = () => checkCodeChanges(IDN, 'https://ep.test'), asked = () => x.w.asked.at(-1)!.since, one = (id: string, more = {}) => ({ id, at: '2027-01-02T09:30:00Z', by: 'trescon-marketing', count: 1, files: ['next.config.ts'], ...more })
  assert.equal(await run(), 'nothing found'); assert.equal(asked(), undefined); x.changed.head = 'h2'; x.changed.found = [one('c1')]
  for (const [set, want] of [[() => { x.changed.old = true }, 'skipped: not_allowed'], [() => { x.changed.old = false; x.w.mode = 'silent' }, 'skipped: unread'], [() => { x.w.mode = 'ok'; x.changed.found = [{ id: 'x' }] }, 'skipped: unread']] as const) { set(); assert.equal(await run(), want); assert.equal(asked(), 'h1', 'the same changes are looked at again') }
  x.changed.found = [one('c1')]; assert.equal(await run(), '1 found, 1 told'); x.changed.found = []; assert.equal(await run(), 'nothing found'); assert.equal(asked(), 'h2'); assert.equal(x.f.db.notifications.length, 1)
  x.changed.complete = false; assert.equal(await run(), '0 found, 1 told, not everything was checked'); x.changed.found = [one('c2', { by: null, at: null })]; assert.match(await run(), /^1 found, 1 told, not/)
  x.f.db.website_admin_recipients = []; x.f.db.website_admin_approvers = []; x.changed.head = 'h3'; const r = await run(); if (/ 0 told/.test(r)) { await run(); assert.equal(asked(), 'h2', 'nobody was told: looked at again') }
  x.f.fail('website_content_state'); assert.ok(!/told$|nothing/.test(await run())); assert.equal(readChanges({ ok: true, complete: true, found: [] }), null)
})
