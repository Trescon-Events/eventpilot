import test from 'node:test'
import assert from 'node:assert/strict'
import { noteParts } from './task-notes'

const links = (s: string) => noteParts(s).filter(p => p.href).map(p => p.href)
test('nothing of the note is lost', () => { for (const s of ['', 'no link', 'a https://x.com/a, b (https://y.com/b)\n2. c', 'https://x.com']) assert.equal(noteParts(s).map(p => p.text).join(''), s) })
test('brackets and punctuation around an address stay outside', () => {
  assert.deepEqual(links('Decide. (https://search.google.com/search-console/index)'), ['https://search.google.com/search-console/index'])
  assert.deepEqual(links('See https://x.com/a. Then https://x.com/w_(b), ok'), ['https://x.com/a', 'https://x.com/w_(b)'])
  assert.deepEqual(links('https://x.com/?a=1&b=https%3A%2F%2Fy.com%2F'), ['https://x.com/?a=1&b=https%3A%2F%2Fy.com%2F'])
})
test('only web addresses become links', () => assert.deepEqual(links('javascript:alert(1) data:text/html,x www.x.com https://'), []))
