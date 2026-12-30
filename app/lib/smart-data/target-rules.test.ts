import test from 'node:test'
import assert from 'node:assert/strict'
import { choiceProblem, DEPARTMENT_TARGETS as T, fieldsFor, requestField, resolve, resolveWaiting } from './target-rules'

const v = (id: string, variant: string | null = null, sent = true) => ({ id, label: id, variant, sent }), FREE = v('Free', 'free'), PAID = v('Paid', 'paid')

test('each team sees only its own target; the others choose', () => {
  assert.deepEqual(fieldsFor('Delegate Sales', false, T, 'managed'), ['delegate']); assert.deepEqual(fieldsFor('Delegate Sales', false, T, 'bespoke'), ['bespoke_delegate'])
  assert.deepEqual(fieldsFor('Sponsorship Sales', false, T, null), ['vendor']); assert.deepEqual(fieldsFor('Media & PR', false, T, null), ['media'])
  for (const d of ['Marketing', 'DRT', 'Inside Sales', null]) assert.equal(fieldsFor(d, false, T, null).length, 7)
  assert.equal(fieldsFor('Delegate Sales', true, T, null).length, 7)
  assert.ok(!fieldsFor('Marketing', false, T, 'bespoke').includes('delegate'))
  assert.equal(fieldsFor('Production', false, { Production: 'choose' }, null).length, 7)
})
test('the purpose decides the target field', () => {
  assert.deepEqual(requestField('sponsor', null, 'managed'), { purpose: 'sponsor', field: 'vendor' })
  assert.deepEqual(requestField('delegate', null, 'bespoke'), { purpose: 'bespoke_delegate', field: 'bespoke_delegate' })
  assert.ok('error' in requestField('bespoke_delegate', null, 'managed')); assert.ok('error' in requestField('other', null, null)); assert.ok('error' in requestField('other', 'delegate', 'bespoke')); assert.ok('error' in requestField('toString', null, null))
  assert.deepEqual(requestField('other', 'media', null), { purpose: 'other', field: 'media' })
})
test('Free and Paid: one or both must be chosen, nothing is chosen for them', () => {
  const both = { confirmed: [FREE, PAID], suggested: [] }
  assert.match(choiceProblem(both, [], false)!, /Free or Paid/); assert.ok(choiceProblem(both, [], true)); assert.ok(choiceProblem(both, ['other'], false))
  assert.equal(choiceProblem(both, ['Free'], false), null); assert.equal(choiceProblem(both, ['Free', 'Paid'], false), null)
  assert.equal(resolve([FREE, PAID], []).state, 'choose'); assert.deepEqual(resolve([FREE, PAID], ['Paid']).values, [PAID])
})
test('an event without a target: a suggestion or a request to DRT, and only confirmed values are ever used', () => {
  const none = { confirmed: [], suggested: [v('Maybe')] }
  assert.ok(choiceProblem(none, [], false)); assert.ok(choiceProblem(undefined, ['Maybe'], false)); assert.equal(choiceProblem(none, ['Maybe'], false), null); assert.equal(choiceProblem(none, [], true), null)
  assert.equal(resolve([], ['Maybe']).state, 'none'); assert.deepEqual(resolve([v('Right')], ['Maybe']).values.map(x => x.id), ['Right'])
  assert.equal(resolve([v('New', null, false)], []).state, 'not_in_hubspot')
})
test('people who were waiting: one plain value is given, Free or Paid is asked', () => {
  assert.deepEqual(resolveWaiting({ confirmed: [v('Only')], suggested: [] }, []).map(x => x.id), ['Only'])
  assert.deepEqual(resolveWaiting({ confirmed: [FREE], suggested: [] }, []), []); assert.deepEqual(resolveWaiting({ confirmed: [v('Only')], suggested: [v('Maybe')] }, []), [])
  assert.deepEqual(resolveWaiting({ confirmed: [FREE, PAID], suggested: [] }, ['Free', 'Paid']), [FREE, PAID])
})
