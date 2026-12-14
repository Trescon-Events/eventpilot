/** GET /api/finance/overview — the dashboard numbers: this week's run, what waits at each step, payments due in 4 weeks, renewals in 30 days. Finance admins, viewers, reviewers, the Board and Madhu; scoped to what the person may see. */
import { NextRequest, NextResponse } from 'next/server'
import { requireFp, can } from '@/app/lib/finance-portal/access'
import { overviewData } from '@/app/lib/finance-portal/reports'

export const runtime = 'nodejs'

export async function GET(req: NextRequest) {
  const a = await requireFp(req, can.overview)
  if (!a.ok) return a.res
  try { return NextResponse.json(await overviewData(a.ctx)) } catch (e) { console.error(e); return NextResponse.json({ error: 'Could not load' }, { status: 500 }) }
}
