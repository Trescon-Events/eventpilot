import { test } from 'node:test'
import assert from 'node:assert/strict'
import { companiesIn, companyPage, mergeCompanies, morePages, pieces, plainText, readDirectory, siteOf, type Page } from './read-companies'
import type { AskAi } from './ask-ai'

const ai = (f: (material: string, instructions: string) => unknown): AskAi => async (_l, i, m) => f(m, i) as never

test('logos count: a picture is read as its description', () => {
  assert.equal(plainText('![Acme Bank](https://cdn.x/a.png) [![Beta](b.png)](/beta)'), 'Acme Bank [Beta](/beta)')
})
test('text is split without losing any of it', () => {
  const t = Array.from({ length: 500 }, (_, i) => `Company ${i} ${'x'.repeat(i % 90)}`).join('\n')
  assert.equal(pieces(t, 1000).join('\n'), t); assert.ok(pieces(t, 1000).every(p => p.length <= 1000)); assert.equal(pieces('y'.repeat(2500), 1000).join('').replace(/\n/g, ''), 'y'.repeat(2500))
})
test('only real pages of the same list are followed', () => {
  const l = morePages('https://e.com/exhibitors', ['https://e.com/exhibitors?page=2', '/exhibitors?page=10', '/exhibitors/page/3/', 'https://evil.com/exhibitors?page=2', '/news?page=2', '/exhibitors?sort=az', '/exhibitors?letter=B', '/exhibitors#x', 'mailto:a@b.c'])
  assert.deepEqual(l, ['https://e.com/exhibitors?letter=B', 'https://e.com/exhibitors?page=2', 'https://e.com/exhibitors/page/3/', 'https://e.com/exhibitors?page=10'])
})
test('a social page or the directory itself is not a company website', () => {
  assert.equal(siteOf('https://www.linkedin.com/company/x'), null); assert.equal(siteOf('https://app.e.com/x', 'e.com'), null); assert.equal(siteOf('https://t.co/x'), null)
  assert.equal(siteOf('https://www.acme.com/about', 'e.com'), 'acme.com'); assert.equal(siteOf('https://visit.acme.com', 'e.com'), 'visit.acme.com')
})
test('names, links and websites that are not on the page are thrown away', async () => {
  const page: Page = { text: '[Acme Bank](/ex/acme) acme.com, Bahrain\n[Beta Ltd](/ex/beta)', links: ['https://e.com/ex/acme', 'https://e.com/ex/beta'] }
  const r = await companiesIn(page, 'https://e.com/exhibitors', ai(() => ({ companies: [
    { name: 'Acme Bank', website: 'https://acme.com', country: 'Bahrain', page: '/ex/acme' }, { name: 'Beta Ltd', website: 'beta.com', page: 'https://evil.com/ex/beta' }, { name: 'Invented Corp' }, { name: 'ACME bank' },
  ] })))
  assert.deepEqual(r.companies, [{ name: 'Acme Bank', domain: 'acme.com', country: 'Bahrain', page: 'https://e.com/ex/acme' }, { name: 'Beta Ltd', domain: null, country: null, page: null }])
})
test('the same company on two pages is one row with both details', () => {
  assert.deepEqual(mergeCompanies([{ name: 'Acme Ltd', domain: null, country: 'India', page: null }, { name: 'ACME', domain: 'acme.com', country: null, page: 'p' }]), [{ name: 'Acme Ltd', domain: 'acme.com', country: 'India', page: 'p' }])
})
test('a directory is read to the end, and says what it could not read', async () => {
  const pages: Record<string, Page | null> = {
    'https://e.com/x': { text: 'Alpha', links: ['/x?page=2', '/x?page=3', 'https://agency.com'].map(l => new URL(l, 'https://e.com').href) }, 'https://e.com/x?page=2': { text: 'Beta', links: ['https://e.com/x?page=4', 'https://agency.com/'] }, 'https://e.com/x?page=3': null, 'https://e.com/x?page=4': { text: 'Gamma', links: [] },
  }
  const r = await readDirectory('https://e.com/x', async u => pages[u], ai(m => ({ companies: [{ name: m }] })))
  assert.deepEqual(r.companies.map(c => c.name), ['Alpha', 'Beta', 'Gamma']); assert.deepEqual(r.notes, ['1 page could not be opened.']); assert.deepEqual(r.shared, ['agency.com'])
})
test('a directory that repeats itself for ever is stopped', async () => {
  let n = 0
  const r = await readDirectory('https://e.com/x', async u => { n++; return { text: 'Alpha', links: [`https://e.com/x?page=${Number(u.split('=')[1] ?? 1) + 1}`] } }, ai(() => ({ companies: [{ name: 'Alpha' }] })))
  assert.ok(n <= 6, `${n} pages`); assert.equal(r.companies.length, 1); assert.match(r.notes[0], /stopped after three pages/)
})
test('a page that cannot be opened is an error, not an empty list', async () => {
  await assert.rejects(readDirectory('https://e.com/x', async () => null, ai(() => ({}))), /could not be opened/)
})
test('part of a list that could not be read is reported', async () => {
  const r = await readDirectory('https://e.com/x', async () => ({ text: 'Alpha', links: [] }), ai(() => { throw new Error('down') }))
  assert.equal(r.companies.length, 0); assert.match(r.notes[0], /could not be read/)
})
test('a company page gives its own website, not the organiser\'s', async () => {
  const page = { text: 'Acme Bank. Based in Oman.', links: ['https://agency.com', 'https://acmebank.com/', 'https://partner.org', 'https://linkedin.com/x'] }
  assert.deepEqual(await companyPage('Acme Bank', 'https://e.com/ex/acme', page, new Set(['agency.com']), ai(() => ({ website: 'https://made-up.com', country: 'Oman' }))), { domain: 'acmebank.com', country: 'Oman' })
  assert.deepEqual(await companyPage('Zed', 'https://e.com/ex/zed', page, new Set(['agency.com']), ai(() => ({ website: 'https://made-up.com' }))), { domain: null, country: null })
  assert.equal((await companyPage('Zed', 'https://e.com/ex/zed', page, new Set(['agency.com']), ai(() => ({ website: 'partner.org' })))).domain, 'partner.org')
})
test('empty letters of the alphabet do not end the reading', async () => {
  const at = 'https://e.com/x', all = 'abcdefgh'.split('').map(l => `${at}?letter=${l}`)
  const r = await readDirectory(at, async u => ({ text: u.endsWith('=h') ? 'Hotel One' : u === at ? 'Alpha' : 'nothing', links: all }), ai(m => ({ companies: /Alpha|Hotel/.test(m) ? [{ name: m }] : [] })))
  assert.deepEqual(r.companies.map(c => c.name), ['Alpha', 'Hotel One']); assert.deepEqual(r.notes, [])
})
test('a share button is not the website of every company', async () => {
  const page = { text: 'Zed. Share', links: ['https://addtoany.com/share'] }
  assert.equal((await companyPage('Zed', 'https://e.com/ex/zed', page, new Set(), ai(() => ({ website: null })))).domain, null)
})
