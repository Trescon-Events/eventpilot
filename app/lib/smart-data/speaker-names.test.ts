import test from 'node:test'
import assert from 'node:assert/strict'
import { speakerPerson, speakerState, splitName } from './speaker-names'

test('a name with titles becomes a first and last name', () => {
  assert.deepEqual(splitName('H.E. Dr. Amina Al Testi'), { firstName: 'Amina', lastName: 'Al Testi' })
  assert.deepEqual(splitName('Sam  Example, PhD (Moderator)'), { firstName: 'Sam', lastName: 'Example' })
  assert.deepEqual(splitName('Madonna'), { firstName: 'Madonna', lastName: '' }); assert.deepEqual(splitName('Dr Example'), { firstName: 'Dr', lastName: 'Example' })
  assert.deepEqual(splitName('General Example Person'), { firstName: 'Example', lastName: 'Person' })
})
test('nationality is never sent as a country, and only a profile link is a LinkedIn link', () => {
  const p = speakerPerson({ name: 'Sam Example', title: 'CEO', organization: 'Acme', linkedin_url: 'https://www.linkedin.com/company/acme', nationality_iso2: 'in' } as never, { name: 'S', country: 'India', linkedin: 'https://www.linkedin.com/in/sam-example' } as never)
  assert.deepEqual(p, { firstName: 'Sam', lastName: 'Example', company: 'Acme', jobTitle: 'CEO', linkedinUrl: 'https://www.linkedin.com/in/sam-example' })
})
test('the four states a producer sees', () => {
  assert.equal(speakerState(false, null, false), 'not_sent'); assert.equal(speakerState(true, null, false), 'with_drt')
  assert.equal(speakerState(true, { status: 'enriching', hasEmail: true }, false), 'with_drt'); assert.equal(speakerState(true, { status: 'ready', hasEmail: true }, false), 'ready')
  assert.equal(speakerState(true, { status: 'dropped', hasEmail: false }, false), 'not_found'); assert.equal(speakerState(true, { status: 'needs_completion', hasEmail: false }, false), 'with_drt'); assert.equal(speakerState(true, { status: 'needs_completion', hasEmail: false }, true), 'not_found')
})
