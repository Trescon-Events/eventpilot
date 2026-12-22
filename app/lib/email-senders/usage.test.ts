import test from 'node:test'
import assert from 'node:assert/strict'
import { usageText, inActiveUse } from './usage'

test('usage text names events, roles and flags unused domains', () => {
  const u = { mailboxes: 2, assignments: [{ event: 'FIFF 2027', eventStatus: 'planning', role: 'Closely (LinkedIn + email outreach)' }] }
  assert.match(usageText(u, { kind: 'outreach', tracking: 'sending' }), /2 mailboxes; assigned to FIFF 2027 for Closely/)
  assert.equal(inActiveUse(u), true)
  assert.match(usageText(undefined, { kind: 'outreach', tracking: 'sending' }), /NOT used/)
  assert.match(usageText(undefined, { kind: 'other', tracking: 'portfolio' }), /not a sending domain/)
  assert.equal(inActiveUse({ mailboxes: 3, assignments: [] }), false)
  assert.match(usageText({ mailboxes: 0, assignments: [] }, { kind: 'main_event', tracking: 'sending' }), /event website/)
})
