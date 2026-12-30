import { NextRequest, NextResponse } from 'next/server'
import { runDueSummaries } from '@/app/lib/website-admin/daily-summary-run'

/* GET /api/cron/website-daily-summary   Auth: Authorization: Bearer <CRON_SECRET>
   Backup trigger, called by .github/workflows/website-daily-summary.yml, which GitHub often runs hours late. The app's own timer (instrumentation-node.ts) normally sends first. */
export const runtime = 'nodejs'
export const maxDuration = 120

export async function GET(req: NextRequest) {
  if (req.headers.get('authorization') !== `Bearer ${process.env.CRON_SECRET}`) return NextResponse.json({ error: 'Unauthorised' }, { status: 401 })
  return NextResponse.json({ ok: true, sites: await runDueSummaries() })
}
