import test from 'node:test'
import assert from 'node:assert/strict'
import { suggest, type Colleague } from './email-finder'

const c = (firstName: string, lastName: string, email: string, status = 'good'): Colleague => ({ firstName, lastName, email, status })
const DOTS = [c('Asha', 'Rao', 'asha.rao@acme.com'), c('Omar', 'Said', 'omar.said@acme.com')]

test('writes the name the way two confirmed colleagues are written', () => {
  assert.deepEqual(suggest({ firstName: 'Zoë', lastName: 'Müller' }, DOTS).addresses, ['zoe.muller@acme.com'])
  assert.deepEqual(suggest({ firstName: 'Ali', lastName: 'Al Rashid' }, DOTS).addresses, ['ali.alrashid@acme.com', 'ali.rashid@acme.com'])
})
test('one colleague, unconfirmed addresses or public mail are not a pattern', () => {
  for (const list of [DOTS.slice(0, 1), DOTS.map(x => ({ ...x, status: 'unknown' })), [c('Asha', 'Rao', 'asha.rao@gmail.com'), c('Omar', 'Said', 'omar.said@gmail.com')], []]) assert.deepEqual(suggest({ firstName: 'Zoe', lastName: 'Muller' }, list).addresses, [])
})
test('nothing is suggested where the server accepts every address', () => {
  const r = suggest({ firstName: 'Zoe', lastName: 'Muller' }, [...DOTS, c('X', 'Y', 'info@acme.com', 'risky')]); assert.deepEqual(r.addresses, []); assert.match(r.why, /accepts every address/)
})
test('an initial needs three colleagues and a company that writes nearly everyone that way', () => {
  const f = [c('Asha', 'Rao', 'arao@acme.com'), c('Omar', 'Said', 'osaid@acme.com')], third = c('Lena', 'Vogt', 'lvogt@acme.com')
  assert.deepEqual(suggest({ firstName: 'Zoe', lastName: 'Muller' }, f).addresses, [])
  assert.deepEqual(suggest({ firstName: 'Zoe', lastName: 'Muller' }, [...f, third]).addresses, ['zmuller@acme.com'])
  assert.deepEqual(suggest({ firstName: 'Zoe', lastName: 'Muller' }, [...f, third, ...DOTS]).addresses, ['zoe.muller@acme.com'])
})
test('an address a colleague already has is never suggested', () => {
  assert.deepEqual(suggest({ firstName: 'Asha', lastName: 'Rao' }, DOTS).addresses, [])
})
test('a first name alone, or a name in another script, gives nothing', () => {
  assert.deepEqual(suggest({ firstName: 'Zoe', lastName: '' }, DOTS).addresses, []); assert.deepEqual(suggest({ firstName: '李', lastName: '雷' }, DOTS).addresses, [])
  assert.deepEqual(suggest({ firstName: 'Zoe', lastName: 'Muller' }, [c('Asha', 'Rao', 'asha@acme.com'), c('Omar', 'Said', 'omar@acme.com')]).addresses, [])
})
