/** POST /api/finance/requests/[id]/cancel {reason} — the requester (or a finance admin) cancels an unpaid request. Nothing is deleted. */
import { NextRequest, NextResponse } from 'next/server'
import { requireFp, can } from '@/app/lib/finance-portal/access'
import { canSeeRequest, loadRequest } from '@/app/lib/finance-portal/requests'
import { cancelRequest } from '@/app/lib/finance-portal/workflow'

export const runtime = 'nodejs'

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const a = await requireFp(req)
  if (!a.ok) return a.res
  const row = await loadRequest((await params).id)
  if (!row || !canSeeRequest(a.ctx, row)) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  const body = await req.json().catch(() => null)
  try {
    const r = await cancelRequest(a.ctx, row, typeof body?.reason === 'string' ? body.reason : '', can.financeAdmin(a.ctx))
    return r.ok ? NextResponse.json({ ok: true }) : NextResponse.json({ error: r.error }, { status: r.code })
  } catch (e) { console.error(e); return NextResponse.json({ error: 'Something went wrong cancelling' }, { status: 500 }) }
}
