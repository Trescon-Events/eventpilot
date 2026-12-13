/**
 * /api/hr/salary-access — who may see salary and payroll.
 *
 *   GET            → { board: [...], grants: [...] }          (Board members only)
 *   GET ?q=ana     → staff search for the "add a person" box   (Board members only)
 *   POST  {staff_id, note?}  → give one named person access     (Board members only)
 *   PATCH {id}               → end that person's access         (Board members only)
 *
 * Only a Board member can change the list: someone who was added as an extra person cannot add others.
 * Nothing is deleted — ending access keeps the row (who, when) — and each change goes in fp_audit_log.
 */
import { NextRequest, NextResponse } from 'next/server'
import { supabaseAdmin } from '@/app/lib/supabase'
import { getSession } from '@/app/lib/access/session'
import { isBoardMember } from '@/app/lib/finance/salary-access'

export const runtime = 'nodejs'
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

async function requireBoard(req: NextRequest) {
  const session = getSession(req)
  if (!session?.sid) return { ok: false as const, res: NextResponse.json({ error: 'Not authenticated' }, { status: 401 }) }
  if (!(await isBoardMember(session.sid))) return { ok: false as const, res: NextResponse.json({ error: 'Forbidden — only Board members manage salary access' }, { status: 403 }) }
  return { ok: true as const, staffId: session.sid }
}

async function audit(actor: string, action: string, recordId: string, oldValues: unknown, newValues: unknown, note?: string | null) {
  await supabaseAdmin.from('fp_audit_log').insert({ actor_id: actor, action, record_type: 'salary_access', record_id: recordId, old_values: oldValues ?? null, new_values: newValues ?? null, note: note ?? null })
}

export async function GET(req: NextRequest) {
  const auth = await requireBoard(req)
  if (!auth.ok) return auth.res

  const q = new URL(req.url).searchParams.get('q')?.trim()
  if (q !== undefined && q !== null && new URL(req.url).searchParams.has('q')) {
    if (q.length < 2) return NextResponse.json([])
    const safe = q.replace(/[%,()*]/g, ' ')
    const { data } = await supabaseAdmin.from('staff_members').select('id, name, email, department')
      .eq('is_active', true).neq('account_type', 'vendor')
      .or(`name.ilike.%${safe}%,email.ilike.%${safe}%`).order('name').limit(8)
    return NextResponse.json(data ?? [])
  }

  const [board, grants] = await Promise.all([
    supabaseAdmin.from('fp_role_assignments').select('staff:staff_id(id, name, email)').eq('role', 'board_approver').eq('active', true),
    supabaseAdmin.from('hr_salary_access_grants').select('id, note, created_at, staff:staff_id(id, name, email), granted:granted_by(name)').eq('active', true).order('created_at'),
  ])
  return NextResponse.json({ board: (board.data ?? []).map((r: { staff: unknown }) => r.staff), grants: grants.data ?? [] })
}

export async function POST(req: NextRequest) {
  const auth = await requireBoard(req)
  if (!auth.ok) return auth.res
  const body = await req.json().catch(() => null)
  const staffId = body?.staff_id
  if (typeof staffId !== 'string' || !UUID.test(staffId)) return NextResponse.json({ error: 'staff_id required' }, { status: 400 })
  const note = typeof body?.note === 'string' ? body.note.trim().slice(0, 300) || null : null

  const { data: person } = await supabaseAdmin.from('staff_members').select('id, name, is_active, account_type').eq('id', staffId).maybeSingle()
  if (!person || person.is_active === false || person.account_type === 'vendor') return NextResponse.json({ error: 'That person cannot be given access' }, { status: 400 })
  if (await isBoardMember(staffId)) return NextResponse.json({ error: 'They are a Board member already' }, { status: 409 })

  const { data, error } = await supabaseAdmin.from('hr_salary_access_grants').insert({ staff_id: staffId, note, granted_by: auth.staffId }).select('id').single()
  if (error) return NextResponse.json({ error: error.code === '23505' ? 'They already have access' : 'Could not save' }, { status: error.code === '23505' ? 409 : 500 })
  await audit(auth.staffId, 'salary_access.grant', data.id, null, { staff_id: staffId, name: person.name }, note)
  return NextResponse.json({ ok: true })
}

export async function PATCH(req: NextRequest) {
  const auth = await requireBoard(req)
  if (!auth.ok) return auth.res
  const body = await req.json().catch(() => null)
  const id = body?.id
  if (typeof id !== 'string' || !UUID.test(id)) return NextResponse.json({ error: 'id required' }, { status: 400 })
  const { data: row } = await supabaseAdmin.from('hr_salary_access_grants').select('id, staff_id, active').eq('id', id).maybeSingle()
  if (!row || !row.active) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  const { error } = await supabaseAdmin.from('hr_salary_access_grants').update({ active: false, ended_by: auth.staffId, ended_at: new Date().toISOString() }).eq('id', id)
  if (error) return NextResponse.json({ error: 'Could not save' }, { status: 500 })
  await audit(auth.staffId, 'salary_access.end', id, { staff_id: row.staff_id, active: true }, { active: false })
  return NextResponse.json({ ok: true })
}
