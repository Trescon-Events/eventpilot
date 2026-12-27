import { NextRequest, NextResponse } from 'next/server'
import { hasCronSecret } from '@/app/lib/access/require-admin'
import { runSignals } from '@/app/lib/signals/run'

/* GET /api/cron/signals: reads the shared mailbox, files and handles new notices, sends alerts and reminders (GitHub Actions: signals-scan.yml).
   Auth: Authorization: Bearer <CRON_SECRET>. */
export async function GET(req: NextRequest) {
  if (!hasCronSecret(req.headers.get('authorization')?.replace(/^Bearer /, ''))) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  try { return NextResponse.json({ ok: true, runs: await runSignals() }) }
  catch (e) { return NextResponse.json({ error: e instanceof Error ? e.message : 'Scan failed' }, { status: 500 }) }
}
