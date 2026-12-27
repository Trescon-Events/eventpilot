import { NextRequest, NextResponse } from 'next/server'
import { hasCronSecret } from '@/app/lib/access/require-admin'
import { runExpiryCheck } from '@/app/lib/registry/expiry-run'

/* GET /api/cron/credential-expiry: refreshes readable expiry dates and sends the reminders (GitHub Actions: credential-expiry.yml). Bearer CRON_SECRET. */
export async function GET(req: NextRequest) {
  if (!hasCronSecret(req.headers.get('authorization')?.replace(/^Bearer /, ''))) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  try { return NextResponse.json({ ok: true, ...(await runExpiryCheck()) }) }
  catch (e) { return NextResponse.json({ error: e instanceof Error ? e.message : 'Failed' }, { status: 500 }) }
}
