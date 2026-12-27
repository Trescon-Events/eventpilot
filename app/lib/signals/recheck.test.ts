import test from 'node:test'
import assert from 'node:assert/strict'
import { eventState, canonicalOf } from './recheck'

const ld = (o: unknown) => `<html><head><script type="application/ld+json">${JSON.stringify(o)}</script></head></html>`
test('no Event data', () => assert.equal(eventState(ld({ '@type': 'Organization' })), 'no_event'))
test('Event without startDate', () => assert.equal(eventState(ld({ '@type': 'Event', name: 'x' })), 'missing_start'))
test('Event with startDate inside @graph', () => assert.equal(eventState(ld({ '@graph': [{ '@type': 'Event', startDate: '2027-05-24' }] })), 'complete'))
test('broken json is ignored', () => assert.equal(eventState('<script type="application/ld+json">{oops</script>'), 'no_event'))
test('canonical parsing', () => {
  assert.equal(canonicalOf('<link rel="canonical" href="https://a.com/" />'), 'https://a.com/')
  assert.equal(canonicalOf('<html></html>'), null)
})
