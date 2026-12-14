/**
 * GET /api/cron/finance-portal-sweep — run hourly on weekdays by .github/workflows/finance-portal-cron.yml.
 * Does the 2-working-day auto-move, adds approved requests to this week's payment run, and sends the 9 am approver emails and the
 * Thursday / Friday / Monday Board emails (each email at most once). Bearer CRON_SECRET only: no session, no development bypass.
 * Lives under /api/cron/* so middleware.ts lets the server-to-server call through.
 * (`?now=` lets the checks pretend it is another time, and only works while FINANCE_EMAIL_DRY_RUN is set, i.e. never in production.)
 */
import { NextRequest, NextResponse } from 'next/server'
import { runScheduled } from '@/app/lib/finance-portal/scheduled'

export const runtime = 'nodejs'
export const maxDuration = 120

async function handle(req: NextRequest) {
  const secret = process.env.CRON_SECRET
  if (!secret || req.headers.get('authorization') !== `Bearer ${secret}`) return NextResponse.json({ error: 'Unauthorised' }, { status: 401 })
  const fake = process.env.FINANCE_EMAIL_DRY_RUN ? req.nextUrl.searchParams.get('now') : null
  const now = fake && !Number.isNaN(Date.parse(fake)) ? new Date(fake) : new Date()
  try { return NextResponse.json({ ok: true, ...(await runScheduled(now)) }) }
  catch (e) { console.error(e); return NextResponse.json({ error: 'Scheduled run failed' }, { status: 500 }) }
}
export { handle as GET, handle as POST }
