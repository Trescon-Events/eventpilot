import { NextRequest, NextResponse } from 'next/server'
import { supabaseAdmin } from '@/app/lib/supabase'
import { getSession } from '@/app/lib/access/session'
import { savePassword, vaultEnabled } from '@/app/lib/email-senders/vault'
import { writeAudit } from '@/app/lib/email-senders/audit'

const admin = (req: NextRequest) => { const s = getSession(req); return s && s.adm && !s.vt ? s : null }

/* GET -> whether the vault is on and which mailboxes have a saved password (never the password). */
export async function GET(req: NextRequest) {
  if (!admin(req)) return NextResponse.json({ error: 'Admins only.' }, { status: 403 })
  const { data } = await supabaseAdmin.from('email_vault_entries').select('mailbox_id, set_at')
  return NextResponse.json({ enabled: vaultEnabled(), entries: data ?? [] })
}

/* POST { mailbox_id, password } -> save (or replace) a mailbox password, encrypted. The audit row records that it changed, never the value. */
export async function POST(req: NextRequest) {
  const s = admin(req)
  if (!s) return NextResponse.json({ error: 'Admins only.' }, { status: 403 })
  if (!vaultEnabled()) return NextResponse.json({ error: 'The password vault is not enabled yet. It needs the EMAIL_VAULT_KEY setting first.' }, { status: 409 })
  const b = await req.json().catch(() => ({}))
  if (typeof b.mailbox_id !== 'string' || typeof b.password !== 'string' || b.password.length < 8) return NextResponse.json({ error: 'A mailbox and a password of at least 8 characters are required.' }, { status: 400 })
  try { await savePassword(b.mailbox_id, b.password, s.sid) } catch (e) { return NextResponse.json({ error: e instanceof Error ? e.message : 'Could not save.' }, { status: 500 }) }
  await writeAudit(s, { action: 'vault_password_set', entity: 'email_mailboxes', entityId: b.mailbox_id })
  return NextResponse.json({ ok: true })
}
