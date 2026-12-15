/** GET /api/finance/subscriptions/[id] — one tool's history: every renewal and top-up request raised for it, and what was paid. Finance admins, viewers, Board, Madhu, and the tool's owner. */
import { NextRequest, NextResponse } from 'next/server'
import { supabaseAdmin } from '@/app/lib/supabase'
import { requireFp, can, isUuid } from '@/app/lib/finance-portal/access'
import { refNo, STATUS_LABEL } from '@/app/lib/finance-portal/requests'

export const runtime = 'nodejs'

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const a = await requireFp(req)
  if (!a.ok) return a.res
  const id = (await params).id
  if (!isUuid(id)) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  const { data: s } = await supabaseAdmin.from('fp_subscriptions').select('id, tool_name, owner_staff_id').eq('id', id).maybeSingle()
  if (!s || !(can.seeAll(a.ctx) || s.owner_staff_id === a.ctx.staffId)) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  const { data: reqs } = await supabaseAdmin.from('fp_requests').select('id, number, kind, status, amount, currency, due_date, created_at').eq('subscription_id', id).neq('status', 'planned').order('due_date', { ascending: false })
  const paidIds = (reqs ?? []).filter(r => r.status === 'paid').map(r => r.id)
  const { data: pays } = paidIds.length ? await supabaseAdmin.from('fp_payments').select('request_id, amount_paid, currency, paid_date').in('request_id', paidIds) : { data: [] }
  return NextResponse.json((reqs ?? []).map(r => ({ ...r, ref: refNo(r.number), amount: Number(r.amount), status_label: STATUS_LABEL[r.status] ?? r.status, payment: (pays ?? []).find(p => p.request_id === r.id) ?? null })))
}
