import test from 'node:test'
import assert from 'node:assert/strict'

test('round trip, random IV, tamper detected, off without a key', async () => {
  delete process.env.EMAIL_VAULT_KEY
  const { encryptSecret, decryptSecret, vaultEnabled } = await import('./vault')
  assert.equal(vaultEnabled(), false); assert.throws(() => encryptSecret('x'), /not enabled/)
  process.env.EMAIL_VAULT_KEY = 'ab'.repeat(32)
  assert.equal(vaultEnabled(), true)
  const a = encryptSecret('S3cret!'), b = encryptSecret('S3cret!')
  assert.notEqual(a, b); assert.equal(decryptSecret(a), 'S3cret!')
  const raw = Buffer.from(a, 'base64'); raw[raw.length - 1] ^= 1
  assert.throws(() => decryptSecret(raw.toString('base64')))
  process.env.EMAIL_VAULT_KEY = 'cd'.repeat(32); assert.throws(() => decryptSecret(a))
})
test('a short or non-hex key counts as not enabled', async () => {
  const { vaultEnabled } = await import('./vault')
  process.env.EMAIL_VAULT_KEY = 'abc'; assert.equal(vaultEnabled(), false)
})
