/**
 * /api/finance/subscriptions — the subscription register (PRD 3.5).
 *   GET            finance admins, finance viewers, the Board and Madhu see everything; an owner sees their own tools. Includes the renewal request
 *                  for the current renewal date and flags ("renewal rejected — cancel it", "renewal date has passed").
 *   GET ?pick=1    a short list of active subscriptions for the top-up form (any signed-in staff).
 *   POST           add a subscription (finance admin).
 *   PATCH {id,...} edit, or {id, cancel: true, reason} to mark it cancelled (finance admin). Nothing is deleted.
 * Only the last 4 digits of a card are accepted or stored.
 */
import { NextRequest, NextResponse } from 'next/server'
import { supabaseAdmin } from '@/app/lib/supabase'
import { requireFp, can, isUuid } from '@/app/lib/finance-portal/access'
import { logAudit } from '@/app/lib/finance-portal/audit'
import { parseSubInput, checkSubRefs, softwareTypeId } from '@/app/lib/finance-portal/subscriptions'
import { refNo, STATUS_LABEL } from '@/app/lib/finance-portal/requests'

export const runtime = 'nodejs'
type Named = { name: string } | { name: string }[] | null
const nm = (v: Named) => (Array.isArray(v) ? v[0]?.name : v?.name) ?? null
const COLS = 'id, tool_name, owner_staff_id, purpose, billing_cycle, next_renewal_date, amount, currency, card_last4, cost_kind, event_id, office_code, expense_type_id, status, cancelled_reason, created_at, updated_at, owner:owner_staff_id(name), type:expense_type_id(name)'

export async function GET(req: NextRequest) {
  const a = await requireFp(req)
  if (!a.ok) return a.res
  const c = a.ctx
  if (req.nextUrl.searchParams.get('pick')) {
    const { data } = await supabaseAdmin.from('fp_subscriptions').select('id, tool_name, currency, amount, billing_cycle, expense_type_id, cost_kind, event_id, office_code').eq('status', 'active').order('tool_name')
    return NextResponse.json(data ?? [])
  }
  let q = supabaseAdmin.from('fp_subscriptions').select(COLS).order('status').order('next_renewal_date', { nullsFirst: false })
  if (!can.seeAll(c)) q = q.eq('owner_staff_id', c.staffId)
  const { data, error } = await q
  if (error) return NextResponse.json({ error: 'Could not load' }, { status: 500 })
  const ids = (data ?? []).map(s => s.id)
  const { data: reqs } = ids.length ? await supabaseAdmin.from('fp_requests').select('id, number, subscription_id, kind, status, due_date').in('subscription_id', ids).eq('kind', 'subscription_renewal') : { data: [] }
  const today = new Date(Date.now() + 4 * 3600000).toISOString().slice(0, 10)
  const out = (data ?? []).map(s => {
    const cur = (reqs ?? []).find(r => r.subscription_id === s.id && r.due_date === s.next_renewal_date) ?? null
    return {
      ...s, amount: Number(s.amount), owner_name: nm(s.owner as Named), type_name: nm(s.type as Named), owner: undefined, type: undefined,
      renewal_request: cur ? { id: cur.id, ref: refNo(cur.number), status: cur.status, status_label: STATUS_LABEL[cur.status] ?? cur.status } : null,
      cancel_it: cur?.status === 'rejected' && s.status === 'active',
      date_passed: s.status === 'active' && s.billing_cycle !== 'usage' && !!s.next_renewal_date && s.next_renewal_date < today,
      can_edit: can.financeAdmin(c),
    }
  })
  return NextResponse.json(out)
}

export async function POST(req: NextRequest) {
  const a = await requireFp(req, can.financeAdmin)
  if (!a.ok) return a.res
  const body = await req.json().catch(() => null)
  const p = parseSubInput(body)
  if ('error' in p) return NextResponse.json({ error: p.error }, { status: 400 })
  const v = p.value
  const bad = await checkSubRefs(v)
  if (bad) return NextResponse.json({ error: bad }, { status: 400 })
  const typeId = v.expense_type_id ?? (await softwareTypeId())
  const { data, error } = await supabaseAdmin.from('fp_subscriptions').insert({ ...v, expense_type_id: typeId, created_by: a.ctx.staffId }).select('id').single()
  if (error) { console.error(error); return NextResponse.json({ error: 'Could not save' }, { status: 500 }) }
  try { await logAudit({ actorId: a.ctx.staffId, action: 'subscription.create', recordType: 'subscription', recordId: data.id, newValues: { ...v, expense_type_id: typeId } }) }
  catch (e) { console.error(e); return NextResponse.json({ error: 'Saved, but the audit log failed — tell Madhu' }, { status: 500 }) }
  return NextResponse.json({ ok: true, id: data.id })
}

export async function PATCH(req: NextRequest) {
  const a = await requireFp(req, can.financeAdmin)
  if (!a.ok) return a.res
  const body = await req.json().catch(() => null)
  if (!isUuid(body?.id)) return NextResponse.json({ error: 'id required' }, { status: 400 })
  const { data: old } = await supabaseAdmin.from('fp_subscriptions').select('*').eq('id', body.id).maybeSingle()
  if (!old) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  let patch: Record<string, unknown>, action: string, note: string | null = null
  if (body.cancel === true) {
    const reason = typeof body.reason === 'string' ? body.reason.trim().slice(0, 300) : ''
    if (reason.length < 3) return NextResponse.json({ error: 'Give a reason for cancelling' }, { status: 400 })
    if (old.status === 'cancelled') return NextResponse.json({ error: 'Already cancelled' }, { status: 409 })
    patch = { status: 'cancelled', cancelled_reason: reason }; action = 'subscription.cancel'; note = reason
  } else {
    if (old.status === 'cancelled') return NextResponse.json({ error: 'A cancelled subscription cannot be edited' }, { status: 409 })
    const p = parseSubInput({ ...old, ...body })
    if ('error' in p) return NextResponse.json({ error: p.error }, { status: 400 })
    const bad = await checkSubRefs(p.value)
    if (bad) return NextResponse.json({ error: bad }, { status: 400 })
    patch = { ...p.value }; action = 'subscription.update'
  }
  const { error } = await supabaseAdmin.from('fp_subscriptions').update({ ...patch, updated_at: new Date().toISOString() }).eq('id', old.id)
  if (error) { console.error(error); return NextResponse.json({ error: 'Could not save' }, { status: 500 }) }
  try { await logAudit({ actorId: a.ctx.staffId, action, recordType: 'subscription', recordId: old.id, oldValues: old, newValues: patch, note }) }
  catch (e) { console.error(e); return NextResponse.json({ error: 'Saved, but the audit log failed — tell Madhu' }, { status: 500 }) }
  return NextResponse.json({ ok: true })
}
