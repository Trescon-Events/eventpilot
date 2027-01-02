import test from 'node:test'
import assert from 'node:assert/strict'
import { cleanKey, MANAGED_KEYS, secretIdOf } from './managed-keys'

test('cleanKey accepts one key, strips Bearer, rejects junk', () => {
  assert.equal(cleanKey('  sk-abc123def456ghi  '), 'sk-abc123def456ghi')
  assert.equal(cleanKey('Bearer sk-abc123def456ghi'), 'sk-abc123def456ghi')
  assert.equal(cleanKey('my key is sk-abc123def456'), null)
  assert.equal(cleanKey('short'), null)
  assert.equal(cleanKey('abc123def456\nghi789'), null)
})
test('ten keys, unique env names and secret ids', () => {
  assert.equal(MANAGED_KEYS.length, 10)
  assert.equal(new Set(MANAGED_KEYS.map(k => secretIdOf(k))).size, 10)
})
