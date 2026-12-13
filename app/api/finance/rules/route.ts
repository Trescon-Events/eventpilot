/**
 * /api/finance/rules — approval rules: expense group or type + scope -> internal approver (PRD 2.3).
 *   GET                        finance admins, Board, finance viewers (read)
 *   GET ?check=1&type_id=..&cost_kind=..&event_id=..&office_code=..   which rule would apply (finance admins)
 *   POST  {group_code|type_id, scope_kind, event_id?, office_code?, approver_staff_id}   finance admins
 *   PATCH {id, approver_staff_id?, active?}   finance admins (a rule is switched off, never deleted)
 * Only finance admins (and Madhu) change rules; every change is audit-logged with old and new values.
 */
import { NextRequest, NextResponse } from 'next/server'
import { supabaseAdmin } from '@/app/lib/supabase'
import { requireFp, can, isUuid } from '@/app/lib/finance-portal/access'
import { logAudit } from '@/app/lib/finance-portal/audit'
import { resolveApprover } from '@/app/lib/finance-portal/rules'

export const runtime = 'nodejs'
const SCOPES = ['all_events', 'event', 'office', 'corporate', 'all']

async function validApprover(id: string) {
  const { data } = await supabaseAdmin.from('staff_members').select('id, name, is_active, account_type').eq('id', id).maybeSingle()
  return data && data.is_active !== false && data.account_type !== 'vendor' ? data : null
}

export async function GET(req: NextRequest) {
  const a = await requireFp(req, c => can.financeAdmin(c) || can.seeAll(c), 'Not allowed to see approval rules')
  if (!a.ok) return a.res
  const url = new URL(req.url)
  if (url.searchParams.get('check') === '1') {
    if (!can.financeAdmin(a.ctx)) return NextResponse.json({ error: 'Only finance admins' }, { status: 403 })
    const typeId = url.searchParams.get('type_id'), kind = url.searchParams.get('cost_kind') as 'event' | 'office' | 'corporate'
    if (!isUuid(typeId) || !['event', 'office', 'corporate'].includes(kind)) return NextResponse.json({ error: 'type_id and cost_kind required' }, { status: 400 })
    const { data: t } = await supabaseAdmin.from('fp_expense_types').select('group_code').eq('id', typeId).maybeSingle()
    if (!t) return NextResponse.json({ error: 'Unknown type' }, { status: 400 })
    const hit = await resolveApprover({ typeId, groupCode: t.group_code, costKind: kind, eventId: url.searchParams.get('event_id'), officeCode: url.searchParams.get('office_code') })
    return NextResponse.json({ match: hit })
  }
  const { data, error } = await supabaseAdmin.from('fp_approval_rules')
    .select('id, group_code, type_id, scope_kind, event_id, office_code, active, created_at, approver:approver_staff_id(id, name), type:type_id(name, group_code), event:event_id(name)')
    .order('active', { ascending: false }).order('created_at')
  if (error) return NextResponse.json({ error: 'Could not load rules' }, { status: 500 })
  // Every group/type with NO active rule at all: finance admins see a warning to add one (PRD 2.3).
  const [g, ty] = await Promise.all([supabaseAdmin.from('fp_expense_groups').select('code, name'), supabaseAdmin.from('fp_expense_types').select('id, group_code, name').eq('active', true)])
  const act = (data ?? []).filter(r => r.active)
  const uncovered = (ty.data ?? []).filter(t => !act.some(r => r.type_id === t.id || (!r.type_id && r.group_code === t.group_code))).map(t => ({ group: g.data?.find(x => x.code === t.group_code)?.name, type: t.name }))
  return NextResponse.json({ rules: data ?? [], uncovered })
}

export async function POST(req: NextRequest) {
  const a = await requireFp(req, can.financeAdmin, 'Only finance admins change approval rules')
  if (!a.ok) return a.res
  const b = await req.json().catch(() => null)
  if (!b || !SCOPES.includes(b.scope_kind) || !isUuid(b.approver_staff_id)) return NextResponse.json({ error: 'scope_kind and approver_staff_id are required' }, { status: 400 })
  const hasType = isUuid(b.type_id), hasGroup = typeof b.group_code === 'string' && b.group_code
  if (hasType === !!hasGroup) return NextResponse.json({ error: 'Give either an expense type or an expense group' }, { status: 400 })
  if (b.scope_kind === 'event' && !isUuid(b.event_id)) return NextResponse.json({ error: 'event_id required for a one-event rule' }, { status: 400 })
  if (b.scope_kind === 'office' && !b.office_code) return NextResponse.json({ error: 'office_code required for a one-office rule' }, { status: 400 })
  const approver = await validApprover(b.approver_staff_id)
  if (!approver) return NextResponse.json({ error: 'That person cannot be an approver' }, { status: 400 })

  const row = {
    group_code: hasGroup ? b.group_code : null, type_id: hasType ? b.type_id : null, scope_kind: b.scope_kind,
    event_id: b.scope_kind === 'event' ? b.event_id : null, office_code: b.scope_kind === 'office' ? b.office_code : null,
    approver_staff_id: approver.id, created_by: a.ctx.staffId,
  }
  // The same group/type + scope can only have one active rule: otherwise "who approves" would be a coin flip.
  let dup = supabaseAdmin.from('fp_approval_rules').select('id').eq('active', true).eq('scope_kind', row.scope_kind)
  dup = row.type_id ? dup.eq('type_id', row.type_id) : dup.is('type_id', null).eq('group_code', row.group_code!)
  dup = row.event_id ? dup.eq('event_id', row.event_id) : dup.is('event_id', null)
  dup = row.office_code ? dup.eq('office_code', row.office_code) : dup.is('office_code', null)
  const { data: d } = await dup.limit(1)
  if (d?.length) return NextResponse.json({ error: 'There is already an active rule for exactly this. Change that one instead.' }, { status: 409 })

  const { data, error } = await supabaseAdmin.from('fp_approval_rules').insert(row).select('id').single()
  if (error) return NextResponse.json({ error: 'Could not save (check the event, office and type exist)' }, { status: 400 })
  try { await logAudit({ actorId: a.ctx.staffId, action: 'rule.create', recordType: 'approval_rule', recordId: data.id, newValues: { ...row, approver: approver.name } }) }
  catch (e) { console.error(e); return NextResponse.json({ error: 'Saved, but the audit log failed — tell Madhu' }, { status: 500 }) }
  return NextResponse.json({ ok: true, id: data.id })
}

export async function PATCH(req: NextRequest) {
  const a = await requireFp(req, can.financeAdmin, 'Only finance admins change approval rules')
  if (!a.ok) return a.res
  const b = await req.json().catch(() => null)
  if (!isUuid(b?.id)) return NextResponse.json({ error: 'id required' }, { status: 400 })
  const { data: old } = await supabaseAdmin.from('fp_approval_rules').select('*').eq('id', b.id).maybeSingle()
  if (!old) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  const patch: Record<string, unknown> = {}
  if (b.approver_staff_id !== undefined) {
    if (!isUuid(b.approver_staff_id) || !(await validApprover(b.approver_staff_id))) return NextResponse.json({ error: 'That person cannot be an approver' }, { status: 400 })
    patch.approver_staff_id = b.approver_staff_id
  }
  if (typeof b.active === 'boolean') patch.active = b.active
  if (!Object.keys(patch).length) return NextResponse.json({ error: 'Nothing to change' }, { status: 400 })
  const { error } = await supabaseAdmin.from('fp_approval_rules').update(patch).eq('id', old.id)
  if (error) return NextResponse.json({ error: 'Could not save' }, { status: 500 })
  try { await logAudit({ actorId: a.ctx.staffId, action: 'rule.update', recordType: 'approval_rule', recordId: old.id, oldValues: { approver_staff_id: old.approver_staff_id, active: old.active }, newValues: patch }) }
  catch (e) { console.error(e); return NextResponse.json({ error: 'Saved, but the audit log failed — tell Madhu' }, { status: 500 }) }
  return NextResponse.json({ ok: true })
}
