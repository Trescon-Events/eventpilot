import { NextRequest, NextResponse } from 'next/server'
import { gateApi } from '@/app/lib/email-senders/access'
import { runDnsChecks } from '@/app/lib/email-senders/run-checks'
import { syncAlerts } from '@/app/lib/email-senders/alerts'

/* POST { domainId? } -> run the DNS check now for one domain (or all). Admin-only. */
export async function POST(req: NextRequest) {
  const g = await gateApi(req, 'user')
  if (g instanceof NextResponse) return g
  const body = await req.json().catch(() => ({}))
  try { { const checked = await runDnsChecks(typeof body.domainId === 'string' ? body.domainId : undefined); return NextResponse.json({ checked, alerts: await syncAlerts() }) } }
  catch (e) { return NextResponse.json({ error: e instanceof Error ? e.message : 'Check failed' }, { status: 500 }) }
}
