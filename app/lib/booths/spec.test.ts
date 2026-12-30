import test from 'node:test'
import assert from 'node:assert/strict'
import { contentMatches, fileProblem, missingSlots, parseBoothLines, slotsFor, MAX_FILE_BYTES } from './spec'

test('each booth type asks only for its own panels', () => {
  assert.deepEqual(slotsFor('1x2', false).map(s => s.key), ['logo', 'top_banner', 'bottom_banner', 'reference'])
  assert.ok(!slotsFor('2x2', false).some(s => s.key === 'top_banner' || s.key === 'outer_wall'))
  assert.ok(slotsFor('2x2', true).some(s => s.key === 'outer_wall'))
  assert.equal(slotsFor('3x3', false).find(s => s.key === 'back_wall')?.size, '300 cm wide x 250 cm high')
})
test('file type and size limits', () => {
  const [logo] = slotsFor('1x2', false), art = slotsFor('1x2', false)[1]
  assert.equal(fileProblem(logo, 'Logo.AI', 10), null)
  assert.ok(fileProblem(art, 'wall.exe', 10)); assert.ok(fileProblem(art, 'wall', 10)); assert.ok(fileProblem(art, 'wall.png', 10))
  assert.ok(fileProblem(art, 'wall.ai', 0)); assert.equal(fileProblem(art, 'wall.ai', MAX_FILE_BYTES), null); assert.ok(fileProblem(art, 'wall.ai', MAX_FILE_BYTES + 1))
})
test('contents must match the extension', () => {
  const t = (s: string) => new TextEncoder().encode(s)
  assert.ok(contentMatches('ai', t('%PDF-1.6'))); assert.ok(contentMatches('ai', t('%!PS-Adobe-3.0'))); assert.ok(contentMatches('eps', new Uint8Array([0xc5, 0xd0, 0xd3, 0xc6, 1])))
  assert.ok(contentMatches('png', new Uint8Array([0x89, 0x50, 0x4e, 0x47]))); assert.ok(contentMatches('svg', t('<?xml version="1.0"?><svg>')))
  assert.ok(!contentMatches('pdf', t('MZ\x90'))); assert.ok(!contentMatches('svg', t('<html>'))); assert.ok(!contentMatches('jpg', t('%PDF-1.4'))); assert.ok(!contentMatches('exe', t('MZ')))
})
test('missing files are named', () => {
  assert.deepEqual(missingSlots('1x2', false, ['logo', 'top_banner']), ['Bottom banner', 'Final artwork for reference'])
  assert.deepEqual(missingSlots('1x2', false, ['logo', 'top_banner', 'bottom_banner', 'reference']), [])
})
test('pasted booth list', () => {
  const r = parseBoothLines('Acme, 2x2, A-10, corner\nFoo, Inc., 1x2\n\nBar\t3 x 3\tB2\nNo type here\n2x2\nPod Co, 1x2, corner')
  assert.deepEqual(r.booths, [
    { company_name: 'Acme', booth_type: '2x2', booth_number: 'A-10', is_corner: true },
    { company_name: 'Foo, Inc.', booth_type: '1x2', booth_number: null, is_corner: false },
    { company_name: 'Bar', booth_type: '3x3', booth_number: 'B2', is_corner: false },
  ])
  assert.equal(r.errors.length, 3)
})
