import crypto from 'crypto'
import { supabaseAdmin } from '@/app/lib/supabase'

/* Encrypted mailbox passwords. AES-256-GCM with its own key (EMAIL_VAULT_KEY, 64 hex chars = 32 bytes; generate with `openssl rand -hex 32`), kept apart from the OAuth key so a leak of one never exposes the other.
   The vault stays OFF until that key is set. Passwords are never logged or returned except by revealPassword(), which needs a reason and writes an audit row first. */
const IV = 12, TAG = 16
export function vaultEnabled(): boolean { return /^[0-9a-fA-F]{64}$/.test(process.env.EMAIL_VAULT_KEY ?? '') }
function key(): Buffer { if (!vaultEnabled()) throw new Error('The password vault is not enabled yet (EMAIL_VAULT_KEY is not set).'); return Buffer.from(process.env.EMAIL_VAULT_KEY!, 'hex') }

export function encryptSecret(plain: string): string {
  const iv = crypto.randomBytes(IV); const c = crypto.createCipheriv('aes-256-gcm', key(), iv)
  const ct = Buffer.concat([c.update(plain, 'utf8'), c.final()])
  return Buffer.concat([iv, c.getAuthTag(), ct]).toString('base64')
}
export function decryptSecret(enc: string): string {
  const raw = Buffer.from(enc, 'base64'); const d = crypto.createDecipheriv('aes-256-gcm', key(), raw.subarray(0, IV))
  d.setAuthTag(raw.subarray(IV, IV + TAG))
  return Buffer.concat([d.update(raw.subarray(IV + TAG)), d.final()]).toString('utf8')
}

export async function savePassword(mailboxId: string, plain: string, staffId: string) {
  const row = { mailbox_id: mailboxId, encrypted_password: encryptSecret(plain), set_by: staffId, set_at: new Date().toISOString() }
  const { error } = await supabaseAdmin.from('email_vault_entries').upsert(row, { onConflict: 'mailbox_id' })
  if (error) throw new Error('Could not save.')
}
/* The reveal is logged BEFORE the password is decrypted; if logging fails, nothing is revealed. */
export async function revealPassword(mailboxId: string, staffId: string, reason: string): Promise<string | null> {
  const { data: e } = await supabaseAdmin.from('email_vault_entries').select('id, encrypted_password').eq('mailbox_id', mailboxId).maybeSingle()
  if (!e) return null
  const { error } = await supabaseAdmin.from('email_vault_reveals').insert({ entry_id: e.id, revealed_by: staffId, reason })
  if (error) throw new Error('Could not log the reveal, so nothing was revealed.')
  return decryptSecret(e.encrypted_password)
}
