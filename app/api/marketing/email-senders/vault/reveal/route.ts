import { NextRequest, NextResponse } from 'next/server'
import { getSession } from '@/app/lib/access/session'
import { revealPassword, vaultEnabled } from '@/app/lib/email-senders/vault'
import { writeAudit } from '@/app/lib/email-senders/audit'

/* POST { mailbox_id, reason } -> reveal one mailbox password to an admin. Reason required; every reveal is logged (who, when, why) before the password is decrypted. Never cached. */
export async function POST(req: NextRequest) {
  const s = getSession(req)
  if (!s || !s.adm || s.vt) return NextResponse.json({ error: 'Admins only.' }, { status: 403 })
  if (!vaultEnabled()) return NextResponse.json({ error: 'The password vault is not enabled yet.' }, { status: 409 })
  const b = await req.json().catch(() => ({}))
  const reason = typeof b.reason === 'string' ? b.reason.trim() : ''
  if (typeof b.mailbox_id !== 'string' || reason.length < 4) return NextResponse.json({ error: 'Say why you need the password (a few words).' }, { status: 400 })
  try {
    const pw = await revealPassword(b.mailbox_id, s.sid, reason)
    if (pw === null) return NextResponse.json({ error: 'No password is saved for this mailbox.' }, { status: 404 })
    await writeAudit(s, { action: 'vault_password_revealed', entity: 'email_mailboxes', entityId: b.mailbox_id, reason })
    return NextResponse.json({ password: pw }, { headers: { 'Cache-Control': 'no-store' } })
  } catch (e) { return NextResponse.json({ error: e instanceof Error ? e.message : 'Could not reveal.' }, { status: 500 }) }
}
