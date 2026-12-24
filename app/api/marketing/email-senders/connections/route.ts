import { NextRequest, NextResponse } from 'next/server'
import { gateDomainsApi } from '@/app/lib/email-senders/access'
import { msStatus, saveMsConn, testMs, OUTREACH_TENANT } from '@/app/lib/email-senders/ms-graph'
import { googleStatus, saveGoogleClient, testGoogle } from '@/app/lib/email-senders/google'
import { writeAudit } from '@/app/lib/email-senders/audit'

/* GET -> connection status for Microsoft (outreach tenant) and Google. POST { kind: 'microsoft' | 'google', test? , … } -> save credentials (encrypted, never shown again) or test them. Admin only. */
export async function GET(req: NextRequest) {
  { const g = await gateDomainsApi(req, 'admin'); if (g instanceof NextResponse) return g }
  return NextResponse.json({ microsoft: { tenant: OUTREACH_TENANT, configured: (await msStatus(OUTREACH_TENANT)).configured }, google: await googleStatus() })
}
export async function POST(req: NextRequest) {
  const g = await gateDomainsApi(req, 'admin'); if (g instanceof NextResponse) return g
  const b = await req.json().catch(() => ({})) as Record<string, unknown>
  const str = (k: string, min: number) => (typeof b[k] === 'string' && (b[k] as string).trim().length >= min ? (b[k] as string).trim() : null)
  if (b.kind === 'microsoft') {
    if (b.test === true) return NextResponse.json(await testMs(OUTREACH_TENANT))
    const tenantId = str('tenantId', 30), clientId = str('clientId', 30), clientSecret = str('clientSecret', 10)
    if (!tenantId || !clientId || !clientSecret) return NextResponse.json({ error: 'Paste the tenant id, client id and secret value.' }, { status: 400 })
    try { await saveMsConn(OUTREACH_TENANT, { tenantId, clientId, clientSecret }, g.session.sid) } catch { return NextResponse.json({ error: 'Could not save. Is the encryption key configured?' }, { status: 500 }) }
    await writeAudit(g.session, { action: 'microsoft_graph_saved', entity: 'integration', entityId: OUTREACH_TENANT })
    return NextResponse.json({ ok: true, test: await testMs(OUTREACH_TENANT) })
  }
  if (b.kind === 'google') {
    if (b.test === true) return NextResponse.json(await testGoogle())
    const clientId = str('clientId', 20), clientSecret = str('clientSecret', 10)
    if (!clientId || !clientSecret) return NextResponse.json({ error: 'Paste the OAuth client id and secret.' }, { status: 400 })
    try { await saveGoogleClient(clientId, clientSecret, g.session.sid) } catch { return NextResponse.json({ error: 'Could not save. Is the encryption key configured?' }, { status: 500 }) }
    await writeAudit(g.session, { action: 'google_client_saved', entity: 'integration', entityId: 'google_oauth' })
    return NextResponse.json({ ok: true })
  }
  return NextResponse.json({ error: 'Bad request.' }, { status: 400 })
}
