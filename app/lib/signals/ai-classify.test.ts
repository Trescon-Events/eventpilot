import test from 'node:test'
import assert from 'node:assert/strict'
import { parseVerdict, toClassified } from './ai-classify'

test('valid verdict becomes a classified signal; AI can never set a level', () => {
  const v = parseVerdict('```json\n{"relevant":true,"vendor":"Cloudflare Inc","section":"code","needs_human":true,"title":"Build failed","summary":"x","site_domain":"Example.com","deadline":"2027-01-05"}\n```')
  assert.ok(v); const c = toClassified(v!)
  assert.equal(c.kind, 'ai_needs_human'); assert.equal(c.site_domain, 'example.com'); assert.equal(c.deadline, '2027-01-05'); assert.equal(c.source, 'cloudflare_inc')
})
test('bad section, bad json and missing fields are rejected', () => {
  assert.equal(parseVerdict('not json'), null)
  assert.equal(parseVerdict('{"relevant":true,"section":"nope","title":"t"}'), null)
  assert.equal(parseVerdict('{"section":"code","title":"t"}'), null)
})
test('junk domain and date are dropped, not stored', () => {
  const v = parseVerdict('{"relevant":true,"section":"cloud","title":"t","site_domain":"http://evil","deadline":"soon"}')
  assert.equal(v?.site_domain, null); assert.equal(v?.deadline, null)
})
