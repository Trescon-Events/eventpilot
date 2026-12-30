import { test } from 'node:test'
import assert from 'node:assert/strict'
import { suggest } from './event-match'

const V = (...l: string[]) => l.map(label => ({ id: label, label })), pick = (name: string, l: string[], year: number | null = 2027) => suggest({ name, year }, V(...l)).map(m => m.id)
test('short names, year and word order do not matter; Free and Paid come together', () => {
  assert.deepEqual(pick('World AI Show Philippines 2027', [' World AI Show Philippines - Free', 'World AI Show Philippines - Paid', 'WAIS India - Free']), [' World AI Show Philippines - Free', 'World AI Show Philippines - Paid'])
  assert.deepEqual(pick('World Cyber Security Show Malaysia 2027', ['WCSS Malaysia - Free', 'WCSS Indonesia - Free']), ['WCSS Malaysia - Free'])
  assert.deepEqual(pick('Dubai FinTech Summit 2027', ['DFS', 'FinTech Dubai Startups']), ['DFS']); assert.deepEqual(pick('World Police Summit 2027', ['WPS Paid', 'WPS Law Enforcement']), ['WPS Paid'])
  assert.deepEqual(pick('World AI Show Enterprise India 2027', ['WAIS Enterprise AI India - Free', 'WAIS India - Free']), ['WAIS Enterprise AI India - Free'])
  assert.deepEqual(pick('Routemobile Dubai Inhouse Nov 2026', ['Route Mobile BNG Inhouse Sep 26', 'Routemobile Dubai Inhouse Nov 2026'], 2026), ['Routemobile Dubai Inhouse Nov 2026'])
})
test('another city is never suggested, and another topic is not either', () => {
  assert.deepEqual(pick('WAIS Manufacturing Mumbai 2027', ['World AI Show Manufacturing Delhi Free']), []); assert.deepEqual(pick('World AI Show Dubai Manufacturing 2027', ['World AI Show Dubai', 'World AI Show Dubai Supply Chain, Ports & Logistics - Free']), [])
  assert.deepEqual(pick('World AI Show Abu Dhabi Government & Public Services 2027', ['World AI Show Dubai']), []); assert.deepEqual(pick('Bespoke India 2027', ['WAIS India - Free', 'Cyber India']), [])
})
test('an edition abroad is its own event, and the month decides between two of the same client', () => {
  assert.deepEqual(pick('Dubai FinTech Summit New York 2027', ['DFS - Free', 'Dubai FinTech Summit India', 'Dubai FinTech Summit New York']), ['Dubai FinTech Summit New York']); assert.deepEqual(pick('Dubai FinTech Summit 2027', ['Dubai FinTech Summit India']), [])
  assert.deepEqual(pick('Aerospike Jakarta Inhouse Dec 2026', ['Aerospike Jakarta Sep 26', 'Aerospike Jakarta Inhouse Dec 2026'], 2026), ['Aerospike Jakarta Inhouse Dec 2026'])
  assert.deepEqual(pick('World AI Show Mumbai Annual Finale 2027', ['World AI Show Mumbai']), ['World AI Show Mumbai']); assert.deepEqual(pick('World AI Show Indonesia 2027', ['WAIS Indonesia 2025', 'World AI Show Indonesia 2026']), ['World AI Show Indonesia 2026'])
})
test('this year wins, then no year, then an older year with a warning', () => {
  const l = ['World AI Show Malaysia 2026', 'World AI Show Malaysia 2027', 'WAIS Malaysia']
  assert.deepEqual(pick('World AI Show Malaysia 2027', l), [l[1]]); assert.deepEqual(pick('World AI Show Malaysia 2027', [l[0], l[2]]), [l[2]])
  assert.match(suggest({ name: 'World AI Show Malaysia 2027', year: 2027 }, V(l[0]))[0].why, /made for 2026/)
})
