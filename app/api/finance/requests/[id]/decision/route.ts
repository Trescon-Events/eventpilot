/**
 * POST /api/finance/requests/[id]/decision {action: 'approve' | 'send_back' | 'reject', comment}
 * The internal approver (or Madhu) decides at the internal step; a finance reviewer for the request's office (or a finance admin / Madhu)
 * decides at the finance check. The server works out which step it is from the request's status and re-checks who is asking.
 * Nobody decides their own request, and the person who approved internally does not also do the finance check.
 * (Board decisions use /board, added in the next step.)
 */
import { NextRequest, NextResponse } from 'next/server'
import { requireFp } from '@/app/lib/finance-portal/access'
import { canSeeRequest, loadRequest } from '@/app/lib/finance-portal/requests'
import { decide } from '@/app/lib/finance-portal/workflow'

export const runtime = 'nodejs'

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const a = await requireFp(req)
  if (!a.ok) return a.res
  const row = await loadRequest((await params).id)
  if (!row || !canSeeRequest(a.ctx, row)) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  const body = await req.json().catch(() => null)
  const action = body?.action
  if (action !== 'approve' && action !== 'send_back' && action !== 'reject') return NextResponse.json({ error: 'action must be approve, send_back or reject' }, { status: 400 })
  try {
    const r = await decide(a.ctx, row, action, typeof body?.comment === 'string' ? body.comment : '')
    return r.ok ? NextResponse.json({ ok: true, status: r.status }) : NextResponse.json({ error: r.error }, { status: r.code })
  } catch (e) { console.error(e); return NextResponse.json({ error: 'Something went wrong recording the decision' }, { status: 500 }) }
}
