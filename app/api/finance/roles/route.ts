/**
 * /api/finance/roles — who holds which Finance Portal role (PRD 2.1).
 *
 *   GET             → current role holders (finance admins, Board, Madhu)
 *   GET ?q=ana      → staff search for the "add" box          (finance admins, Board, Madhu)
 *   POST  {staff_id, role, office_code?}                     (finance admins; the Board role: Board members only)
 *   PATCH {id}      → end a role                             (same rule)
 *
 * The Board role also unlocks SALARY and payroll (app/lib/finance/salary-access.ts), so it can only be given or taken
 * by an actual Board member, never by a finance admin alone, and the last Board member cannot be removed.
 * Nothing is deleted; every change is audit-logged.
 */
import { NextRequest, NextResponse } from 'next/server'
import { supabaseAdmin } from '@/app/lib/supabase'
import { requireFp, can, FP_ROLES, FP_ROLE_LABEL, isUuid, type FpRole } from '@/app/lib/finance-portal/access'
import { logAudit } from '@/app/lib/finance-portal/audit'

export const runtime = 'nodejs'
const manage = (c: Parameters<typeof can.financeAdmin>[0]) => can.financeAdmin(c) || can.boardMember(c)

export async function GET(req: NextRequest) {
  const a = await requireFp(req, manage, 'Only finance admins and Board members manage roles')
  if (!a.ok) return a.res
  const url = new URL(req.url)
  if (url.searchParams.has('q')) {
    const q = (url.searchParams.get('q') ?? '').trim().replace(/[%,()*]/g, ' ')
    if (q.length < 2) return NextResponse.json([])
    const { data } = await supabaseAdmin.from('staff_members').select('id, name, email, department, office_id')
      .eq('is_active', true).neq('account_type', 'vendor').or(`name.ilike.%${q}%,email.ilike.%${q}%`).order('name').limit(8)
    return NextResponse.json(data ?? [])
  }
  const { data, error } = await supabaseAdmin.from('fp_role_assignments')
    .select('id, role, office_code, created_at, staff:staff_id(id, name, email), granted:granted_by(name)')
    .eq('active', true).order('role').order('created_at')
  if (error) return NextResponse.json({ error: 'Could not load roles' }, { status: 500 })
  // Suggested Board members: staff the Staff Portal files under the Board department who do not hold the Board role yet.
  // Only a suggestion: the Board role is the authority and only a Board member can give it (it also unlocks salary).
  const held = new Set((data ?? []).filter(r => r.role === 'board_approver').map(r => (Array.isArray(r.staff) ? r.staff[0]?.id : (r.staff as { id: string } | null)?.id)))
  const { data: dept } = await supabaseAdmin.from('staff_members').select('id, name, email, department, role').eq('is_active', true).neq('account_type', 'vendor').ilike('department', 'board').order('name')
  const board_suggestions = (dept ?? []).filter(d => !held.has(d.id))
  return NextResponse.json({ roles: data ?? [], labels: FP_ROLE_LABEL, board_suggestions })
}

export async function POST(req: NextRequest) {
  const a = await requireFp(req, manage, 'Only finance admins and Board members manage roles')
  if (!a.ok) return a.res
  const body = await req.json().catch(() => null)
  const role = body?.role as FpRole
  if (!isUuid(body?.staff_id) || !(FP_ROLES as readonly string[]).includes(role)) return NextResponse.json({ error: 'staff_id and a valid role are required' }, { status: 400 })
  if (role === 'board_approver' && !can.boardMember(a.ctx)) return NextResponse.json({ error: 'Only a Board member can give the Board role (it also unlocks salary)' }, { status: 403 })
  if (role !== 'board_approver' && !can.financeAdmin(a.ctx)) return NextResponse.json({ error: 'Only finance admins give this role' }, { status: 403 })
  let office: string | null = null
  if (role === 'finance_reviewer' && body?.office_code) {
    const { data: o } = await supabaseAdmin.from('fp_offices').select('code').eq('code', String(body.office_code)).eq('active', true).maybeSingle()
    if (!o) return NextResponse.json({ error: 'Unknown office' }, { status: 400 })
    office = o.code
  }
  const { data: person } = await supabaseAdmin.from('staff_members').select('id, name, is_active, account_type').eq('id', body.staff_id).maybeSingle()
  if (!person || person.is_active === false || person.account_type === 'vendor') return NextResponse.json({ error: 'That person cannot hold a role' }, { status: 400 })

  const { data, error } = await supabaseAdmin.from('fp_role_assignments')
    .insert({ staff_id: person.id, role, office_code: office, granted_by: a.ctx.staffId }).select('id').single()
  if (error) return NextResponse.json({ error: error.code === '23505' ? 'They already hold this role' : 'Could not save' }, { status: error.code === '23505' ? 409 : 500 })
  try { await logAudit({ actorId: a.ctx.staffId, action: 'role.grant', recordType: 'role', recordId: data.id, newValues: { staff: person.name, role, office } }) }
  catch (e) { console.error(e); return NextResponse.json({ error: 'Saved, but the audit log failed — tell Madhu' }, { status: 500 }) }
  return NextResponse.json({ ok: true, id: data.id })
}

export async function PATCH(req: NextRequest) {
  const a = await requireFp(req, manage, 'Only finance admins and Board members manage roles')
  if (!a.ok) return a.res
  const body = await req.json().catch(() => null)
  if (!isUuid(body?.id)) return NextResponse.json({ error: 'id required' }, { status: 400 })
  const { data: row } = await supabaseAdmin.from('fp_role_assignments').select('id, role, office_code, active, staff:staff_id(name)').eq('id', body.id).maybeSingle()
  if (!row || !row.active) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  if (row.role === 'board_approver') {
    if (!can.boardMember(a.ctx)) return NextResponse.json({ error: 'Only a Board member can end the Board role' }, { status: 403 })
    const { count } = await supabaseAdmin.from('fp_role_assignments').select('id', { count: 'exact', head: true }).eq('role', 'board_approver').eq('active', true)
    if ((count ?? 0) <= 1) return NextResponse.json({ error: 'There must always be at least one Board member' }, { status: 409 })
  } else if (!can.financeAdmin(a.ctx)) return NextResponse.json({ error: 'Only finance admins end this role' }, { status: 403 })

  const { error } = await supabaseAdmin.from('fp_role_assignments').update({ active: false, ended_at: new Date().toISOString() }).eq('id', row.id)
  if (error) return NextResponse.json({ error: 'Could not save' }, { status: 500 })
  const who = Array.isArray(row.staff) ? row.staff[0]?.name : (row.staff as { name?: string } | null)?.name
  try { await logAudit({ actorId: a.ctx.staffId, action: 'role.end', recordType: 'role', recordId: row.id, oldValues: { staff: who, role: row.role, office: row.office_code, active: true }, newValues: { active: false } }) }
  catch (e) { console.error(e); return NextResponse.json({ error: 'Saved, but the audit log failed — tell Madhu' }, { status: 500 }) }
  return NextResponse.json({ ok: true })
}
