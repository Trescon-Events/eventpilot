import test from 'node:test'
import assert from 'node:assert/strict'
import { archiveFolder, archivesOf, checkArchiveFolder, editionYear, pageSignature } from './site-archive'
import { setupAnswer } from './site-setup'

const A = { at: '/philippines2027/', from: '/philippines/', origin: 'https://99579927.wais-philippines.pages.dev', label: 'World AI Show Philippines 2027', event_id: 'e', made_at: '2027-04-20' }
test('the archive address: the website name plus a year, however it is typed', () => {
  const c = (x: unknown, base = '/philippines/') => { const r = checkArchiveFolder(base, x); return r.ok ? r.folder : null }
  for (const x of ['philippines2027', '/philippines2027/', 'worldaishow.com/philippines2027', 'https://worldaishow.com/Philippines2027/']) assert.equal(c(x), '/philippines2027/')
  assert.equal(c('mumbai/enterprise2027', '/mumbai/enterprise/'), '/mumbai/enterprise2027/'); assert.equal(c('philippines-2027'), '/philippines-2027/')
  for (const x of ['', 'philippines', 'malaysia2027', 'philippines2027/x', 'philippines27', '../philippines2027', null]) assert.equal(c(x), null, String(x))
  assert.equal(c('2027', '/'), null); assert.equal(archiveFolder('/philippines/', '2027'), '/philippines2027/')
})
test('the year comes from the edition that finished', () => { assert.equal(editionYear('X 2026', '2027-04-14'), '2027'); assert.equal(editionYear('World AI Show Malaysia 2027', null), '2027'); assert.equal(editionYear('X', null), '') })
test('only frozen versions are kept, and the router is told nothing internal', () => {
  assert.equal(archivesOf({ archives: [A, { ...A, origin: 'https://wais-philippines.pages.dev' }, { ...A, at: '/' }] }).length, 1); assert.deepEqual(archivesOf(null), [])
  const w = 'https://worldaishow.com/philippines/', s = (on: boolean) => setupAnswer('worldaishow.com', [{ liveUrl: w, on, archives: { archives: [A] } }])!
  assert.deepEqual(s(true).sites, ['/philippines/', '/philippines2027/']); assert.deepEqual(s(false).sites, []); assert.equal(s(false).archives.length, 1); assert.deepEqual(Object.keys(s(true).archives[0]), ['at', 'from', 'origin', 'label'])
})
test('a website is recognised by its title and own files, whatever Cloudflare or the banner add', () => {
  const page = (extra = '', f = 'a1') => `<title>WAIS</title>${extra}<link href="/x/${f}.css"><script src="/x/${f}.js"></script>`
  assert.equal(pageSignature(page('<script src="/_site/setup.js?v=1"></script><script src="/cdn-cgi/x.js"></script>')), pageSignature(page())); assert.notEqual(pageSignature(page('', 'b2')), pageSignature(page())); assert.equal(pageSignature('<title>x</title>'), '')
})
