import test from 'node:test'
import assert from 'node:assert/strict'
import { setCanonical } from './canonical-fix'

const page = (head: string) => `<!doctype html><html><head><title>x</title>${head}</head><body>hi</body></html>`
test('inserts a canonical when none exists', () => {
  const r = setCanonical(page(''), 'example.com'); assert.ok(r.ok && r.changed)
  if (r.ok) { assert.match(r.html, /<link rel="canonical" href="https:\/\/example.com\/" \/>/); assert.ok(r.html.includes('<body>hi</body>')) }
})
test('replaces a wrong canonical', () => {
  const r = setCanonical(page('<link rel="canonical" href="https://www.example.com/">'), 'example.com'); assert.ok(r.ok && r.changed)
  if (r.ok) { assert.equal(r.was, 'https://www.example.com/'); assert.equal((r.html.match(/canonical/g) ?? []).length, 1) }
})
test('already correct is a no-op', () => {
  const r = setCanonical(page('<link rel="canonical" href="https://example.com/" />'), 'example.com'); assert.ok(r.ok && !r.changed)
})
test('refuses two canonicals, fragments and odd domains', () => {
  assert.equal(setCanonical(page('<link rel="canonical" href="a"><link rel="canonical" href="b">'), 'example.com').ok, false)
  assert.equal(setCanonical('<div>no head</div>', 'example.com').ok, false)
  assert.equal(setCanonical(page(''), 'evil.com/x"><script>').ok, false)
})
