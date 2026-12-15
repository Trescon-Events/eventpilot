/** POST /api/finance/requests/[id]/submit — send a draft (or a sent-back request) into the approval chain. Requester only. */
import { NextRequest, NextResponse } from 'next/server'
import { requireFp } from '@/app/lib/finance-portal/access'
import { submitRequest } from '@/app/lib/finance-portal/workflow'
import { loadRequest } from '@/app/lib/finance-portal/requests'

export const runtime = 'nodejs'

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const a = await requireFp(req)
  if (!a.ok) return a.res
  const row = await loadRequest((await params).id)
  if (!row || row.requested_by !== a.ctx.staffId) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  try {
    const r = await submitRequest(a.ctx, row)
    return r.ok ? NextResponse.json({ ok: true, status: r.status }) : NextResponse.json({ error: r.error }, { status: r.code })
  } catch (e) { console.error(e); return NextResponse.json({ error: 'Something went wrong sending the request' }, { status: 500 }) }
}
