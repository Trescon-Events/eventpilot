import { NextRequest, NextResponse } from 'next/server'
import { gateApi } from '@/app/lib/email-senders/access'
import { mailiveryStatus, saveMailiveryKey } from '@/app/lib/email-senders/mailivery'
import { writeAudit } from '@/app/lib/email-senders/audit'


/* GET -> whether a Mailivery key is saved (never the key). POST { key } -> save it, encrypted. Admin-only. */
export async function GET(req: NextRequest) {
  { const g = await gateApi(req, 'admin'); if (g instanceof NextResponse) return g }
  return NextResponse.json(await mailiveryStatus())
}
export async function POST(req: NextRequest) {
  const g = await gateApi(req, 'admin')
  if (g instanceof NextResponse) return g
  const s = g.session
  const b = await req.json().catch(() => ({}))
  if (typeof b.key !== 'string' || b.key.trim().length < 10) return NextResponse.json({ error: 'Paste the whole API key.' }, { status: 400 })
  try { await saveMailiveryKey(b.key, s.sid) } catch { return NextResponse.json({ error: 'Could not save. Is the encryption key configured?' }, { status: 500 }) }
  await writeAudit(s, { action: 'mailivery_key_saved', entity: 'integration', entityId: 'mailivery' })
  return NextResponse.json({ ok: true })
}
