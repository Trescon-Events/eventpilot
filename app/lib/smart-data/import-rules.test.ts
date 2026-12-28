import test from 'node:test'
import assert from 'node:assert/strict'
import { categoryName, cautious, checkerStatus, importedEmail, namesFit, websiteConfirmed } from './import-rules'
import { isBrokenLinkedin, linkedinKey, phoneOf } from './normalize'

test('imported email status is never kinder than the evidence', () => {
  assert.equal(checkerStatus('risky', 'unknown'), 'unknown')
  assert.equal(checkerStatus('risky', 'catch_all'), 'risky')
  assert.equal(cautious('good', 'invalid'), 'unknown')
  assert.equal(cautious('risky', 'good'), 'risky')
  const rec = { status: 'good' as const, at: '2026-08-01' }
  assert.deepEqual(importedEmail(rec, { status: 'invalid', at: '2026-09-01' }), { status: 'invalid', at: '2026-09-01' })
  assert.equal(importedEmail(rec, { status: 'invalid', at: '2026-07-01' }).status, 'unknown')
  assert.deepEqual(importedEmail(rec, { status: 'good', at: '2026-05-01' }), { status: 'good', at: '2026-05-01' }, 'the true check date is used')
  assert.equal(importedEmail(null, null).status, 'unknown')
})

test('names, websites and categories', () => {
  assert.ok(namesFit('Mohammed Al-Rashid', 'Mohamed Al Rashid') && namesFit('', 'Asha Rao') && !namesFit('Asha Rao', 'John Smith'))
  assert.ok(websiteConfirmed(undefined, undefined) && websiteConfirmed('high', 'web_search + ai_verified') && !websiteConfirmed('low', 'web_search') && !websiteConfirmed('high', 'web_search (unverified)'))
  assert.equal(categoryName('Cryptos & Digital Assets'), categoryName('Tokens'))
})

test('encoded LinkedIn IDs keep their case, and broken ones are refused', () => {
  const id = 'ACwAAAExampleExampleExampleExample12345'
  assert.equal(linkedinKey(`https://www.linkedin.com/in/${id}/`), id)
  assert.ok(isBrokenLinkedin(`https://www.linkedin.com/in/${id.toLowerCase()}`))
  assert.equal(linkedinKey(`https://www.linkedin.com/in/${id.toLowerCase()}`), null)
  assert.equal(linkedinKey('linkedin.com/in/Asha-Rao?x=1'), 'asha-rao')
})

test('phones have one stored form', () => {
  assert.equal(phoneOf('+91 98765-43210'), '+919876543210')
  assert.equal(phoneOf('+971 4 123 4567 ext. 12'), '+97141234567')
  assert.equal(phoneOf('123'), null)
})
