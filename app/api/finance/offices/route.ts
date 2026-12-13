/**
 * /api/finance/offices — the editable office list. Codes match staff_members.office_id (dubai, bangalore, ...).
 *   GET                     any signed-in staff
 *   POST  {code, name}      finance admins (a new office)
 *   PATCH {code, name?, active?}  finance admins (switched off, never deleted)
 */
import { NextRequest, NextResponse } from 'next/server'
import { supabaseAdmin } from '@/app/lib/supabase'
import { requireFp, can } from '@/app/lib/finance-portal/access'
import { logAudit } from '@/app/lib/finance-portal/audit'

export const runtime = 'nodejs'
const nm = (v: unknown) => (typeof v === 'string' ? v.trim().replace(/\s+/g, ' ').slice(0, 60) : '')

export async function GET(req: NextRequest) {
  const a = await requireFp(req)
  if (!a.ok) return a.res
  const { data, error } = await supabaseAdmin.from('fp_offices').select('code, name, active, sort_order').order('sort_order').order('name')
  if (error) return NextResponse.json({ error: 'Could not load' }, { status: 500 })
  return NextResponse.json(can.financeAdmin(a.ctx) ? data : data.filter(o => o.active))
}

export async function POST(req: NextRequest) {
  const a = await requireFp(req, can.financeAdmin, 'Only finance admins edit offices')
  if (!a.ok) return a.res
  const b = await req.json().catch(() => null)
  const code = typeof b?.code === 'string' ? b.code.trim().toLowerCase() : ''
  const name = nm(b?.name)
  if (!/^[a-z][a-z0-9_]{1,23}$/.test(code) || !name) return NextResponse.json({ error: 'A short code (letters, numbers, underscore) and a name are required' }, { status: 400 })
  const { error } = await supabaseAdmin.from('fp_offices').insert({ code, name, sort_order: 100 })
  if (error) return NextResponse.json({ error: error.code === '23505' ? 'That office code exists' : 'Could not save' }, { status: error.code === '23505' ? 409 : 500 })
  try { await logAudit({ actorId: a.ctx.staffId, action: 'office.create', recordType: 'office', recordId: code, newValues: { code, name } }) }
  catch (e) { console.error(e); return NextResponse.json({ error: 'Saved, but the audit log failed — tell Madhu' }, { status: 500 }) }
  return NextResponse.json({ ok: true })
}

export async function PATCH(req: NextRequest) {
  const a = await requireFp(req, can.financeAdmin, 'Only finance admins edit offices')
  if (!a.ok) return a.res
  const b = await req.json().catch(() => null)
  const { data: old } = await supabaseAdmin.from('fp_offices').select('code, name, active').eq('code', String(b?.code ?? '')).maybeSingle()
  if (!old) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  const patch: Record<string, unknown> = {}
  if (b.name !== undefined) { const n = nm(b.name); if (!n) return NextResponse.json({ error: 'Name cannot be empty' }, { status: 400 }); patch.name = n }
  if (typeof b.active === 'boolean') patch.active = b.active
  if (!Object.keys(patch).length) return NextResponse.json({ error: 'Nothing to change' }, { status: 400 })
  const { error } = await supabaseAdmin.from('fp_offices').update(patch).eq('code', old.code)
  if (error) return NextResponse.json({ error: 'Could not save' }, { status: 500 })
  try { await logAudit({ actorId: a.ctx.staffId, action: 'office.update', recordType: 'office', recordId: old.code, oldValues: old, newValues: patch }) }
  catch (e) { console.error(e); return NextResponse.json({ error: 'Saved, but the audit log failed — tell Madhu' }, { status: 500 }) }
  return NextResponse.json({ ok: true })
}
