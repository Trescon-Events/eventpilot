import test from 'node:test'
import assert from 'node:assert/strict'
import { clean, DOMAIN_SPEC, MAILBOX_SPEC } from './crud'

test('unknown fields are dropped, known ones kept and trimmed', () => {
  const r = clean(DOMAIN_SPEC, { registrar: ' GoDaddy ', id: 'x', domain: 'evil.com' })
  assert.ok(r.ok && r.row.registrar === 'GoDaddy' && !('id' in r.row) && !('domain' in r.row))
})
test('bad enum, bad date and empty required field are rejected', () => {
  assert.equal(clean(DOMAIN_SPEC, { lifecycle: 'dead' }).ok, false)
  assert.equal(clean(DOMAIN_SPEC, { expiry_date: '17/12/2026' }).ok, false)
  assert.equal(clean(DOMAIN_SPEC, { kind: '' }).ok, false)
})
test('nullable fields can be cleared; numbers are validated', () => {
  const r = clean(MAILBOX_SPEC, { daily_limit: '', warmup_days: '28' }); assert.ok(r.ok && r.row.daily_limit === null && r.row.warmup_days === 28)
  assert.equal(clean(MAILBOX_SPEC, { warmup_days: -1 }).ok, false)
})
