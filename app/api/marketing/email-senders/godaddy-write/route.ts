import { NextRequest, NextResponse } from 'next/server'
import { gateDomainsApi } from '@/app/lib/email-senders/access'
import { godaddyWriteStatus, saveGodaddyWriteToken, testGodaddyWrite } from '@/app/lib/email-senders/godaddy'
import { writeAudit } from '@/app/lib/email-senders/audit'

/* GET -> whether a GoDaddy WRITE token is saved (never the token). POST { key } -> save it, encrypted. POST { test: true } -> check GoDaddy accepts it (read call only). Admin-only. */
export async function GET(req: NextRequest) {
  { const g = await gateDomainsApi(req, 'admin'); if (g instanceof NextResponse) return g }
  return NextResponse.json(await godaddyWriteStatus())
}
export async function POST(req: NextRequest) {
  const g = await gateDomainsApi(req, 'admin')
  if (g instanceof NextResponse) return g
  const b = await req.json().catch(() => ({}))
  if (b.test === true) return NextResponse.json(await testGodaddyWrite())
  if (typeof b.key !== 'string' || b.key.trim().length < 10) return NextResponse.json({ error: 'Paste the whole token.' }, { status: 400 })
  try { await saveGodaddyWriteToken(b.key, g.session.sid) } catch { return NextResponse.json({ error: 'Could not save. Is the encryption key configured?' }, { status: 500 }) }
  await writeAudit(g.session, { action: 'godaddy_write_token_saved', entity: 'integration', entityId: 'godaddy_write' })
  return NextResponse.json({ ok: true, test: await testGodaddyWrite() })
}
