import { test } from 'node:test'
import assert from 'node:assert/strict'
import { ALERT_TYPES } from '../alerts/types'
import { SENDER, senderLine, subjectFor } from './sender-names'

test('an email without a name of its own goes out exactly as before', () => {
  assert.equal(senderLine(undefined), 'EventPilot <noreply@eventpilot.tresconglobal.com>'); assert.equal(senderLine(' '), 'EventPilot <noreply@eventpilot.tresconglobal.com>')
  assert.equal(senderLine('no@x.test'), 'EventPilot <no@x.test>'); assert.equal(senderLine('Event Pilot <no@x.test>'), 'Event Pilot <no@x.test>')
})
test('only the name changes, never the address', () => {
  for (const from of ['no@x.test', 'EventPilot <no@x.test>', 'EventPilot < no@x.test >']) assert.equal(senderLine(from, SENDER.domain), 'Domain Alerts <no@x.test>')
  assert.equal(senderLine(undefined, SENDER.dailySummary), 'Website Daily Summary <noreply@eventpilot.tresconglobal.com>')
  for (const n of Object.values(SENDER)) assert.match(n, /^[A-Za-z ]+$/, 'no characters that need quoting in an address line')
})
test('website and domain alerts have their names', () => {
  const of = (key: string) => ALERT_TYPES.find(t => t.key === key)?.sender
  assert.equal(of('site_health_failed'), 'Website Alerts'); for (const k of ['email_sender_critical', 'email_sender_digest', 'email_sender_change']) assert.equal(of(k), 'Domain Alerts')
})
test('the subject names the website once', () => {
  assert.equal(subjectFor('World AI Show Philippines', 'Website tracking: 1 tag(s) not on the approved list'), 'World AI Show Philippines: Website tracking: 1 tag(s) not on the approved list')
  assert.equal(subjectFor('World AI Show', 'World AI Show: a change needs a few steps'), 'World AI Show: a change needs a few steps'); assert.equal(subjectFor(null, 'Daily summary could not be sent'), 'Daily summary could not be sent')
})
