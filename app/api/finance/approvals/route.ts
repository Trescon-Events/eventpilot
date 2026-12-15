/** GET /api/finance/approvals — the requests waiting for THIS person to decide (internal approver, or finance check), oldest first. */
import { NextRequest, NextResponse } from 'next/server'
import { supabaseAdmin } from '@/app/lib/supabase'
import { requireFp } from '@/app/lib/finance-portal/access'
import { REQUEST_SELECT, shapeRequests, type RequestRow } from '@/app/lib/finance-portal/requests'
import { decisionOptions } from '@/app/lib/finance-portal/workflow'

export const runtime = 'nodejs'

export async function GET(req: NextRequest) {
  const a = await requireFp(req)
  if (!a.ok) return a.res
  const c = a.ctx
  const { data, error } = await supabaseAdmin.from('fp_requests').select(REQUEST_SELECT).in('status', ['awaiting_internal', 'awaiting_finance'])
    .neq('requested_by', c.staffId).order('waiting_since', { ascending: true, nullsFirst: true }).limit(300)
  if (error) return NextResponse.json({ error: 'Could not load' }, { status: 500 })
  const mine: (RequestRow & Record<string, unknown>)[] = []
  for (const r of (data ?? []) as unknown as (RequestRow & Record<string, unknown>)[]) {
    if (r.status === 'awaiting_internal' && r.internal_approver_id !== c.staffId && !c.isOwner) continue   // quick filter before the full check
    const o = await decisionOptions(c, r)
    if (o?.can) mine.push(r)
  }
  return NextResponse.json(await shapeRequests(mine))
}
