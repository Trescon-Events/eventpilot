import test from 'node:test'
import assert from 'node:assert/strict'
import { mailboxStatus } from './types'

test('mailbox status is downgraded by its domain, never upgraded', () => {
  assert.equal(mailboxStatus('Ready', 40, false), 'Ready')
  assert.equal(mailboxStatus('Ready', 20, false), 'At risk')
  assert.equal(mailboxStatus('Warming', 40, true), 'Blocked')
  assert.equal(mailboxStatus('Warming', undefined, undefined), 'Warming')
  assert.equal(mailboxStatus('Not started', 10, true), 'Not started')
  assert.equal(mailboxStatus('Retired', 10, true), 'Retired')
})
