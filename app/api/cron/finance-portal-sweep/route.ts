/**
 * GET /api/cron/finance-portal-sweep — run by a scheduled GitHub Action (added with the notifications step).
 * Moves requests whose internal approver has not acted within 2 working days on to the finance check. Bearer CRON_SECRET only:
 * no session and no development bypass. Lives under /api/cron/* so middleware.ts lets the server-to-server call through.
 */
import { NextRequest, NextResponse } from 'next/server'
import { sweepAutoMove } from '@/app/lib/finance-portal/workflow'

export const runtime = 'nodejs'
export const maxDuration = 60

async function handle(req: NextRequest) {
  const secret = process.env.CRON_SECRET
  if (!secret || req.headers.get('authorization') !== `Bearer ${secret}`) return NextResponse.json({ error: 'Unauthorised' }, { status: 401 })
  try { return NextResponse.json({ ok: true, ...(await sweepAutoMove()) }) }
  catch (e) { console.error(e); return NextResponse.json({ error: 'Sweep failed' }, { status: 500 }) }
}
export { handle as GET, handle as POST }
