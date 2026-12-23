import test from 'node:test'
import assert from 'node:assert/strict'
import { parseRdap } from './registration'
import { parseGodaddyItems, sameExpiry } from './godaddy'
import { validateThresholds } from './thresholds'

test('RDAP: expiry date and registrar name', () => {
  const r = parseRdap({ events: [{ eventAction: 'registration', eventDate: '2020-01-01T00:00:00Z' }, { eventAction: 'expiration', eventDate: '2027-03-05T10:00:00Z' }], entities: [{ roles: ['registrar'], vcardArray: ['vcard', [['version', {}, 'text', '4.0'], ['fn', {}, 'text', 'GoDaddy.com, LLC']]] }] })
  assert.deepEqual(r, { expiry: '2027-03-05', registrar: 'GoDaddy' })
  assert.deepEqual(parseRdap({}), { expiry: null, registrar: null })
})
test('GoDaddy items are normalised, junk ignored', () => {
  const r = parseGodaddyItems([{ domain: 'WAIS-Updates.com', expiresAt: '2027-02-01T00:00:00Z', autoRenew: false, privacy: true, transferLock: true, nameServers: ['a', 'b'] }, {}])
  assert.equal(r.length, 1); assert.equal(r[0].domain, 'wais-updates.com'); assert.equal(r[0].expiry, '2027-02-01'); assert.equal(r[0].autoRenew, false)
})
test('thresholds: ranges and ordering enforced', () => {
  assert.ok(validateThresholds({ expiry_warn_days: 45 }).ok)
  assert.equal(validateThresholds({ expiry_warn_days: 3 }).ok, false)
  assert.equal(validateThresholds({ expiry_critical_days: 40 }).ok, false)
  assert.equal(validateThresholds({ dns_warn_score: 15 }).ok, false)
  assert.equal(validateThresholds({ dns_warn_score: 'x' }).ok, false)
})

test('a one-day UTC difference is the same expiry date; a real change is not', () => {
  assert.equal(sameExpiry('2027-12-15', '2027-12-16'), true); assert.equal(sameExpiry('2027-12-16', '2027-12-16'), true)
  assert.equal(sameExpiry('2027-12-14', '2027-12-16'), false); assert.equal(sameExpiry(null, '2027-12-16'), false); assert.equal(sameExpiry(null, null), true)
})
