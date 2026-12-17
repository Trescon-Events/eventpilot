import test from 'node:test'
import assert from 'node:assert/strict'
import { classify, scoreBlocklists, type ListResult } from './blocklist-check'

test('no answer means clear', () => assert.equal(classify('dbl.spamhaus.org', null).status, 'clear'))
test('127.0.1.2 on Spamhaus DBL is listed', () => assert.deepEqual(classify('dbl.spamhaus.org', ['127.0.1.2']), { status: 'listed', code: '127.0.1.2' }))
test('refusal codes are unchecked, never listed', () => {
  assert.equal(classify('dbl.spamhaus.org', ['127.255.255.254']).status, 'unchecked')
  assert.equal(classify('multi.uribl.com', ['127.0.0.1']).status, 'unchecked')
})
const mk = (s: ListResult['status'], code?: string): ListResult => ({ list: 'x', name: 'X', status: s, code })
test('all clear scores full 25', () => assert.equal(scoreBlocklists([mk('clear'), mk('clear'), mk('clear')]).points, 25))
test('any listing scores 0 and is not ok', () => { const r = scoreBlocklists([mk('clear'), mk('listed', '127.0.1.2'), mk('clear')]); assert.equal(r.points, 0); assert.equal(r.ok, false) })
test('unchecked lists give partial credit and ok stays true', () => { const r = scoreBlocklists([mk('clear'), mk('unchecked'), mk('unchecked')]); assert.equal(r.points, 8); assert.equal(r.ok, true) })
test('everything unchecked gives ok null', () => assert.equal(scoreBlocklists([mk('unchecked'), mk('unchecked')]).ok, null))
