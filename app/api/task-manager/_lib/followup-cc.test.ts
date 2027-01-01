import test from 'node:test'
import assert from 'node:assert/strict'
import { followupCc } from './followup-cc'

const base = { recipientEmail: 'a@x.com', isSuperAdmin: false, mustDoATask: true, brandingInvolved: false, brandingHeadEmail: 'head@x.com', managerEmail: 'boss@x.com' }
test('the manager is copied when their team member has to do the task', () => assert.deepEqual(followupCc(base), ['boss@x.com']))
test('the manager is not copied about tasks the person assigned to others', () => assert.deepEqual(followupCc({ ...base, mustDoATask: false }), []))
test('nobody is copied on the Super Admin reminders', () => assert.deepEqual(followupCc({ ...base, isSuperAdmin: true, brandingInvolved: true }), []))
test('the Branding head stays copied, also on assigned tasks', () => assert.deepEqual(followupCc({ ...base, mustDoATask: false, brandingInvolved: true }), ['head@x.com']))
test('never the recipient, never twice, no blank address', () => {
  assert.deepEqual(followupCc({ ...base, recipientEmail: 'HEAD@x.com', brandingInvolved: true }), ['boss@x.com'])
  assert.deepEqual(followupCc({ ...base, brandingInvolved: true, managerEmail: 'Head@x.com' }), ['head@x.com'])
  assert.deepEqual(followupCc({ ...base, managerEmail: ' ' }), [])
})
