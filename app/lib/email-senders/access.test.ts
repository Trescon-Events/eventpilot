import test from 'node:test'
import assert from 'node:assert/strict'
import { levelFor, atLeast } from './access'

test('platform admins are admin; module tiers map straight through; nobody else gets in', () => {
  assert.equal(levelFor(true, null), 'admin')
  assert.equal(levelFor(false, 'admin'), 'admin')
  assert.equal(levelFor(false, 'user'), 'user')
  assert.equal(levelFor(false, null), null)
  assert.equal(levelFor(false, 'bogus'), null)
})
test('vendor and agency logins never get in, even as platform admin', () => {
  assert.equal(levelFor(true, 'admin', true), null)
})
test('atLeast: user cannot do admin things, admin can do user things, no level can do nothing', () => {
  assert.equal(atLeast('user', 'admin'), false)
  assert.equal(atLeast('admin', 'user'), true)
  assert.equal(atLeast(null, 'user'), false)
})
