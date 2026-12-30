import { NextRequest, NextResponse } from 'next/server'
import { requireSmartData } from '@/app/lib/smart-data/access'
import { getSettings } from '@/app/lib/smart-data/settings'
import { ROLES, AUTO_REQUESTER_DEPARTMENT, type Role } from '@/app/lib/smart-data/roles'
import { TARGETS } from '@/app/lib/smart-data/target-rules'
import { supabaseAdmin } from '@/app/lib/supabase'

/* Settings and roles. Module admins only; the DRT lead may flip their own "away" switch. */
export async function GET(req: NextRequest) {
  const who = await requireSmartData(req, 'lead')
  if ('error' in who) return who.error
  const [settings, roles, staff] = await Promise.all([
    getSettings(),
    supabaseAdmin.from('ld_roles').select('staff_id, role'),
    supabaseAdmin.from('staff_members').select('id, name, department').eq('is_active', true).eq('account_type', 'internal').order('name'),
  ])
  if (roles.error || staff.error) return NextResponse.json({ error: (roles.error ?? staff.error)!.message }, { status: 500 })
  return NextResponse.json({ settings, roles: roles.data, staff: staff.data, autoRequesterDepartment: AUTO_REQUESTER_DEPARTMENT, admin: who.can.admin })
}

const targetTable = (v: unknown): v is Record<string, string> => !!v && typeof v === 'object' && !Array.isArray(v) && Object.keys(v).length <= 100 && Object.entries(v).every(([k, f]) => !!k.trim() && k.length <= 80 && f !== 'bespoke_delegate' && (TARGETS as readonly unknown[]).includes(f))
const NUMBERS = ['lookupsPerDay', 'phonesPerDay', 'requestCreditLimit'] as const

export async function POST(req: NextRequest) {
  const who = await requireSmartData(req, 'lead')
  if ('error' in who) return who.error
  const b = await req.json().catch(() => ({}))
  const deny = () => NextResponse.json({ error: 'Only a module admin can change this.' }, { status: 403 })
  const bad = (m: string) => NextResponse.json({ error: m }, { status: 400 })
  const audit = (action: string, detail: unknown) => supabaseAdmin.from('ld_audit').insert({ staff_id: who.staffId, action, detail })
  const isStaff = async (id: unknown) => typeof id === 'string' && !!(await supabaseAdmin.from('staff_members').select('id').eq('id', id).eq('is_active', true).eq('account_type', 'internal').maybeSingle()).data

  if (b.action === 'setting') {
    const { key, value } = b
    if (key === 'leadAway') { if (typeof value !== 'boolean') return bad('Bad value') }
    else {
      if (!who.can.admin) return deny()
      if (key === 'backupManagerId') { if (value !== null && !(await isStaff(value))) return bad('Choose an active staff member.') }
      else if (NUMBERS.includes(key)) { if (!Number.isInteger(value) || value < 0 || value > 100_000) return bad('Give a whole number.') }
      else if (key === 'departmentTargets') { if (!targetTable(value)) return bad('Choose a target from the list.') }
      else return bad('Unknown setting')
    }
    // ld_settings.value is not null, so "no backup manager" removes the row.
    const { error } = value === null
      ? await supabaseAdmin.from('ld_settings').delete().eq('key', key)
      : await supabaseAdmin.from('ld_settings').upsert({ key, value, updated_by: who.staffId, updated_at: new Date().toISOString() })
    if (error) return NextResponse.json({ error: error.message }, { status: 500 })
    await audit('setting', { key, value })
    return NextResponse.json({ ok: true })
  }

  if (b.action === 'add_role' || b.action === 'remove_role') {
    if (!who.can.admin) return deny()
    const role = b.role as Role
    if (!ROLES.includes(role) || typeof b.staffId !== 'string' || (b.action === 'add_role' && !(await isStaff(b.staffId)))) return bad('Choose a person and a role.')
    const { error } = b.action === 'add_role'
      ? await supabaseAdmin.from('ld_roles').upsert({ staff_id: b.staffId, role, added_by: who.staffId })
      : await supabaseAdmin.from('ld_roles').delete().eq('staff_id', b.staffId).eq('role', role)
    if (error) return NextResponse.json({ error: error.message }, { status: 500 })
    await audit(b.action, { staffId: b.staffId, role })
    return NextResponse.json({ ok: true })
  }
  return bad('Unknown action')
}
