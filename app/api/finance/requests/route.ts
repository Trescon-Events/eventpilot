/**
 * /api/finance/requests
 *   GET ?view=mine|waiting|all&status=&q=   the requests this person may see (see canSeeRequest)
 *   POST {...request fields}                saves a DRAFT (status 'planned'); it is sent with POST /[id]/submit
 *
 * Any signed-in staff member can raise a request; what they can see is decided by their role (app/lib/finance-portal/requests.ts).
 */
import { NextRequest, NextResponse } from 'next/server'
import { supabaseAdmin } from '@/app/lib/supabase'
import { requireFp } from '@/app/lib/finance-portal/access'
import { logAudit } from '@/app/lib/finance-portal/audit'
import { REQUEST_SELECT, visibilityFilter, shapeRequests, parseRequestInput, checkRequestRefs, type RequestRow } from '@/app/lib/finance-portal/requests'

export const runtime = 'nodejs'

export async function GET(req: NextRequest) {
  const a = await requireFp(req)
  if (!a.ok) return a.res
  const url = new URL(req.url)
  const view = url.searchParams.get('view') ?? 'mine'
  const status = url.searchParams.get('status')
  let q = supabaseAdmin.from('fp_requests').select(REQUEST_SELECT)
  if (view === 'mine') q = q.eq('requested_by', a.ctx.staffId)
  else if (view === 'waiting') q = q.eq('waiting_on_id', a.ctx.staffId).neq('status', 'planned')
  else { const f = visibilityFilter(a.ctx); if (f) q = q.or(f) }
  if (status) q = q.in('status', status.split(',').slice(0, 12))
  const { data, error } = await q.order('created_at', { ascending: false }).limit(300)
  if (error) { console.error(error); return NextResponse.json({ error: 'Could not load requests' }, { status: 500 }) }
  return NextResponse.json(await shapeRequests((data ?? []) as unknown as (RequestRow & Record<string, unknown>)[]))
}

export async function POST(req: NextRequest) {
  const a = await requireFp(req)
  if (!a.ok) return a.res
  const body = await req.json().catch(() => null)
  const parsed = parseRequestInput(body)
  if ('error' in parsed) return NextResponse.json({ error: parsed.error }, { status: 400 })
  const v = parsed.value
  if (v.kind === 'subscription_renewal') return NextResponse.json({ error: 'Renewal requests are raised automatically from the subscription register' }, { status: 400 })
  const bad = await checkRequestRefs(v)
  if (bad) return NextResponse.json({ error: bad }, { status: 400 })

  let financeOffice: string | null = v.office_code
  if (!financeOffice && a.ctx.officeId) {
    const { data: o } = await supabaseAdmin.from('fp_offices').select('code').eq('code', a.ctx.officeId).maybeSingle()
    financeOffice = o?.code ?? null
  }

  let commitmentId = v.commitment_id
  if (!commitmentId && v.payment_kind !== 'full' && v.new_commitment_total !== null && v.vendor_id) {
    const { data: c, error: ce } = await supabaseAdmin.from('fp_commitments').insert({
      vendor_id: v.vendor_id, description: v.description, agreed_total: v.new_commitment_total, currency: v.currency, created_by: a.ctx.staffId,
    }).select('id').single()
    if (ce) return NextResponse.json({ error: 'Could not save the agreed total' }, { status: 500 })
    commitmentId = c.id
  }

  const { data, error } = await supabaseAdmin.from('fp_requests').insert({
    kind: v.kind, requested_by: a.ctx.staffId, cost_kind: v.cost_kind, event_id: v.event_id, office_code: v.office_code,
    expense_type_id: v.expense_type_id, vendor_id: v.vendor_id, subscription_id: v.subscription_id, payee_staff_id: v.kind === 'reimbursement' ? a.ctx.staffId : null,
    commitment_id: commitmentId, description: v.description, amount: v.amount, currency: v.currency, due_date: v.due_date,
    stage: v.stage, payment_kind: v.payment_kind, urgent: v.urgent, urgent_reason: v.urgent_reason, status: 'planned', finance_office: financeOffice,
  }).select('id, number').single()
  if (error) { console.error(error); return NextResponse.json({ error: 'Could not save the request' }, { status: 500 }) }
  try { await logAudit({ actorId: a.ctx.staffId, action: 'request.create', recordType: 'request', recordId: data.id, requestId: data.id, newValues: { ...v, commitment_id: commitmentId } }) }
  catch (e) { console.error(e); return NextResponse.json({ error: 'Saved, but the audit log failed — tell Madhu' }, { status: 500 }) }
  return NextResponse.json({ ok: true, id: data.id, number: data.number })
}
