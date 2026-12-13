/**
 * /api/finance/types — expense groups (fixed) and types (editable).
 *   GET                       any signed-in staff (needed to fill in a request)
 *   POST  {group_code, name}  finance admins
 *   PATCH {id, name?, active?, sort_order?}  finance admins (a type is switched off, never deleted)
 */
import { NextRequest, NextResponse } from 'next/server'
import { supabaseAdmin } from '@/app/lib/supabase'
import { requireFp, can, isUuid } from '@/app/lib/finance-portal/access'
import { logAudit } from '@/app/lib/finance-portal/audit'

export const runtime = 'nodejs'
const clean = (v: unknown) => (typeof v === 'string' ? v.trim().replace(/\s+/g, ' ').slice(0, 80) : '')

export async function GET(req: NextRequest) {
  const a = await requireFp(req)
  if (!a.ok) return a.res
  const [g, t] = await Promise.all([
    supabaseAdmin.from('fp_expense_groups').select('code, name, kind, sort_order').order('sort_order'),
    supabaseAdmin.from('fp_expense_types').select('id, group_code, name, active, sort_order').order('sort_order').order('name'),
  ])
  if (g.error || t.error) return NextResponse.json({ error: 'Could not load' }, { status: 500 })
  const all = new URL(req.url).searchParams.get('all') === '1' && can.financeAdmin(a.ctx)
  return NextResponse.json({ groups: g.data, types: all ? t.data : t.data?.filter(x => x.active) })
}

export async function POST(req: NextRequest) {
  const a = await requireFp(req, can.financeAdmin, 'Only finance admins edit expense types')
  if (!a.ok) return a.res
  const b = await req.json().catch(() => null)
  const name = clean(b?.name)
  if (!name || typeof b?.group_code !== 'string') return NextResponse.json({ error: 'group_code and name are required' }, { status: 400 })
  const { data: grp } = await supabaseAdmin.from('fp_expense_groups').select('code').eq('code', b.group_code).maybeSingle()
  if (!grp) return NextResponse.json({ error: 'Unknown group' }, { status: 400 })
  const { data, error } = await supabaseAdmin.from('fp_expense_types').insert({ group_code: grp.code, name, sort_order: 100 }).select('id').single()
  if (error) return NextResponse.json({ error: error.code === '23505' ? 'That type already exists in this group' : 'Could not save' }, { status: error.code === '23505' ? 409 : 500 })
  try { await logAudit({ actorId: a.ctx.staffId, action: 'type.create', recordType: 'expense_type', recordId: data.id, newValues: { group: grp.code, name } }) }
  catch (e) { console.error(e); return NextResponse.json({ error: 'Saved, but the audit log failed — tell Madhu' }, { status: 500 }) }
  return NextResponse.json({ ok: true, id: data.id })
}

export async function PATCH(req: NextRequest) {
  const a = await requireFp(req, can.financeAdmin, 'Only finance admins edit expense types')
  if (!a.ok) return a.res
  const b = await req.json().catch(() => null)
  if (!isUuid(b?.id)) return NextResponse.json({ error: 'id required' }, { status: 400 })
  const { data: old } = await supabaseAdmin.from('fp_expense_types').select('id, group_code, name, active, sort_order').eq('id', b.id).maybeSingle()
  if (!old) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  const patch: Record<string, unknown> = {}
  if (b.name !== undefined) { const n = clean(b.name); if (!n) return NextResponse.json({ error: 'Name cannot be empty' }, { status: 400 }); patch.name = n }
  if (typeof b.active === 'boolean') patch.active = b.active
  if (Number.isInteger(b.sort_order)) patch.sort_order = b.sort_order
  if (!Object.keys(patch).length) return NextResponse.json({ error: 'Nothing to change' }, { status: 400 })
  const { error } = await supabaseAdmin.from('fp_expense_types').update(patch).eq('id', old.id)
  if (error) return NextResponse.json({ error: error.code === '23505' ? 'That name is already used in this group' : 'Could not save' }, { status: error.code === '23505' ? 409 : 500 })
  try { await logAudit({ actorId: a.ctx.staffId, action: 'type.update', recordType: 'expense_type', recordId: old.id, oldValues: old, newValues: patch }) }
  catch (e) { console.error(e); return NextResponse.json({ error: 'Saved, but the audit log failed — tell Madhu' }, { status: 500 }) }
  return NextResponse.json({ ok: true })
}
