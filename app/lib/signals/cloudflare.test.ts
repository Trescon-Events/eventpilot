import test from 'node:test'
import assert from 'node:assert/strict'
import { mergeRules, withoutRule, wwwRedirectRule, type CfRule } from './cloudflare'

test('adds the rule to an empty ruleset, 301 with query string kept', () => {
  const { rules, added } = mergeRules([], 'aiinfranext.com')
  assert.equal(added, true); assert.equal(rules.length, 1)
  assert.equal(rules[0].expression, '(http.host eq "www.aiinfranext.com")')
  const p = rules[0].action_parameters as { from_value: { status_code: number; preserve_query_string: boolean; target_url: { expression: string } } }
  assert.equal(p.from_value.status_code, 301); assert.equal(p.from_value.preserve_query_string, true)
  assert.equal(p.from_value.target_url.expression, 'concat("https://aiinfranext.com", http.request.uri.path)')
})
test('is idempotent and never disturbs other rules', () => {
  const other: CfRule = { id: 'x', action: 'redirect', expression: '(http.request.uri.path eq "/old")', enabled: true }
  const first = mergeRules([other], 'a.com'); assert.equal(first.rules[0], other)
  const second = mergeRules(first.rules, 'a.com'); assert.equal(second.added, false); assert.equal(second.rules.length, 2)
})
test('a disabled look-alike does not count as present', () => {
  const off = { ...wwwRedirectRule('a.com'), enabled: false }
  assert.equal(mergeRules([off], 'a.com').added, true)
})
test('undo removes only the named rule', () => {
  const a: CfRule = { id: '1', action: 'redirect', expression: 'a' }, b: CfRule = { id: '2', action: 'redirect', expression: 'b' }
  assert.deepEqual(withoutRule([a, b], '2'), [a])
})
