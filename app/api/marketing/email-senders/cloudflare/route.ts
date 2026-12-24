import { NextRequest, NextResponse } from 'next/server'
import { gateDomainsApi } from '@/app/lib/email-senders/access'
import { cloudflareStatus, saveCloudflareToken, testCloudflare } from '@/app/lib/email-senders/dns-providers'
import { writeAudit } from '@/app/lib/email-senders/audit'

/* GET -> whether a Cloudflare DNS token is saved (never the token). POST { key } -> save it encrypted. POST { test: true } -> check Cloudflare accepts it (read call only). Admin only. */
export async function GET(req: NextRequest) {
  { const g = await gateDomainsApi(req, 'admin'); if (g instanceof NextResponse) return g }
  return NextResponse.json(await cloudflareStatus())
}
export async function POST(req: NextRequest) {
  const g = await gateDomainsApi(req, 'admin'); if (g instanceof NextResponse) return g
  const b = await req.json().catch(() => ({}))
  if (b.test === true) return NextResponse.json(await testCloudflare())
  if (typeof b.key !== 'string' || b.key.trim().length < 20) return NextResponse.json({ error: 'Paste the whole token.' }, { status: 400 })
  try { await saveCloudflareToken(b.key, g.session.sid) } catch { return NextResponse.json({ error: 'Could not save. Is the encryption key configured?' }, { status: 500 }) }
  await writeAudit(g.session, { action: 'cloudflare_token_saved', entity: 'integration', entityId: 'cloudflare_dns' })
  return NextResponse.json({ ok: true, test: await testCloudflare() })
}
