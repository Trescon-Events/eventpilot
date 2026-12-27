import { NextRequest, NextResponse } from 'next/server'
import { hasCronSecret } from '@/app/lib/access/require-admin'
import { sendWeeklyDigest } from '@/app/lib/signals/digest'

/* GET /api/cron/signals-digest: weekly summary emails (GitHub Actions: signals-digest.yml). Auth: Authorization: Bearer <CRON_SECRET>. */
export async function GET(req: NextRequest) {
  if (!hasCronSecret(req.headers.get('authorization')?.replace(/^Bearer /, ''))) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  try { return NextResponse.json({ ok: true, ...(await sendWeeklyDigest()) }) }
  catch (e) { return NextResponse.json({ error: e instanceof Error ? e.message : 'Digest failed' }, { status: 500 }) }
}
