import { test } from 'node:test'
import assert from 'node:assert/strict'
import { pickMx, pickVerificationTxt } from './ms-graph'
import { parseStats } from './google'

test('Microsoft: ownership TXT and MX are picked from Graph record lists', () => {
  assert.equal(pickVerificationTxt([{ recordType: 'Mx' }, { recordType: 'Txt', text: 'MS=ms12345678' }]), 'MS=ms12345678'); assert.equal(pickVerificationTxt([{ recordType: 'Mx' }]), null)
  assert.deepEqual(pickMx([{ recordType: 'Txt' }, { recordType: 'Mx', mailExchange: 'dfs-updates-com.mail.protection.outlook.com.', preference: 0 }]), { host: 'dfs-updates-com.mail.protection.outlook.com', priority: 0 })
  assert.equal(pickMx([]), null)
})
test('Google: stats are read from double, float and int values and ignore unknown metrics', () => {
  assert.deepEqual(parseStats({ domainStats: [{ metric: 'spam', value: { doubleValue: 0.0012 } }, { metric: 'auth', value: { floatValue: 0.99 } }, { metric: 'delivery_error', value: { intValue: '0' } }, { metric: 'other', value: { doubleValue: 5 } }] }), { spam: 0.0012, auth: 0.99, deliveryError: 0 })
  assert.deepEqual(parseStats({}), {})
})
