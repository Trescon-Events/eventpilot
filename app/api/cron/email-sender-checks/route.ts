import { NextRequest, NextResponse } from 'next/server'
import { runDnsChecks } from '@/app/lib/email-senders/run-checks'
import { syncMailivery } from '@/app/lib/email-senders/mailivery'
import { syncAlerts } from '@/app/lib/email-senders/alerts'

/* GET /api/cron/email-sender-checks — daily DNS health check for every sending domain (GitHub Actions: email-sender-checks.yml).
   Auth: Authorization: Bearer <CRON_SECRET>. */
export async function GET(req: NextRequest) {
  if (req.headers.get('authorization') !== `Bearer ${process.env.CRON_SECRET}`) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  try { { const checked = await runDnsChecks(); const mailivery = await syncMailivery().catch(e => ({ skipped: e instanceof Error ? e.message : 'failed' })); return NextResponse.json({ checked, mailivery, alerts: await syncAlerts({ digest: true }) }) } }
  catch (e) { return NextResponse.json({ error: e instanceof Error ? e.message : 'Check failed' }, { status: 500 }) }
}
