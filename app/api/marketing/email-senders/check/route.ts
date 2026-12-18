import { NextRequest, NextResponse } from 'next/server'
import { getSession } from '@/app/lib/access/session'
import { runDnsChecks } from '@/app/lib/email-senders/run-checks'
import { syncAlerts } from '@/app/lib/email-senders/alerts'

/* POST { domainId? } -> run the DNS check now for one domain (or all). Admin-only. */
export async function POST(req: NextRequest) {
  const session = getSession(req)
  if (!session) return NextResponse.json({ error: 'Not signed in.' }, { status: 401 })
  if (!session.adm || session.vt) return NextResponse.json({ error: 'Admins only.' }, { status: 403 })
  const body = await req.json().catch(() => ({}))
  try { { const checked = await runDnsChecks(typeof body.domainId === 'string' ? body.domainId : undefined); return NextResponse.json({ checked, alerts: await syncAlerts() }) } }
  catch (e) { return NextResponse.json({ error: e instanceof Error ? e.message : 'Check failed' }, { status: 500 }) }
}
