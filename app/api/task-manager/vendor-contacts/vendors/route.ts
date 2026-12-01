/**
 * GET   /api/task-manager/vendor-contacts/vendors — list all vendor accounts with their Task Manager active status
 * PATCH /api/task-manager/vendor-contacts/vendors — activate or deactivate a vendor's Task Manager access (module_access grant)
 *
 * Task Manager Admin Console territory (Khalifa's). Toggling active adds/removes
 * the `module_key = 'task-manager'` row in `module_access` — revoking or restoring
 * the vendor's access to Task Manager and hiding/showing them in Available Now &
 * assignee dropdowns without altering their platform-wide account.
 */
import { NextRequest, NextResponse } from 'next/server'
import { supabaseAdmin } from '@/app/lib/supabase'
import { canAccessTaskManagerAdmin } from '../../_lib/access'
import { getSession as verifiedGetSession } from '@/app/lib/access/session'

function getSession(req: NextRequest) {
  // Signature-verified (2026-09-25 cookie sweep) — never decode tcs_session by hand.
  return verifiedGetSession(req)
}

export async function GET(req: NextRequest) {
  const session = getSession(req)
  if (!(await canAccessTaskManagerAdmin(session))) return NextResponse.json({ error: 'Unauthorised' }, { status: 401 })

  const [{ data: vendors, error }, { data: grants }] = await Promise.all([
    supabaseAdmin
      .from('staff_members')
      .select('id, name, email, vendor_label')
      .eq('account_type', 'vendor')
      .eq('access_enabled', true)
      .order('name'),
    supabaseAdmin
      .from('module_access')
      .select('staff_id')
      .eq('module_key', 'task-manager'),
  ])

  if (error) return NextResponse.json({ error: error.message }, { status: 500 })

  const activeSet = new Set((grants ?? []).map(g => g.staff_id))
  const list = (vendors ?? []).map(v => ({
    ...v,
    task_manager_active: activeSet.has(v.id),
  }))

  return NextResponse.json(list)
}

export async function PATCH(req: NextRequest) {
  const session = getSession(req)
  if (!(await canAccessTaskManagerAdmin(session))) return NextResponse.json({ error: 'Unauthorised' }, { status: 401 })

  const body = await req.json().catch(() => null)
  const vendorStaffId = typeof body?.vendor_staff_id === 'string' ? body.vendor_staff_id.trim() : ''
  const active = Boolean(body?.active)

  if (!vendorStaffId) {
    return NextResponse.json({ error: 'vendor_staff_id is required' }, { status: 400 })
  }

  // Verify the target is indeed a vendor account so this endpoint cannot alter internal staff
  const { data: target, error: targetErr } = await supabaseAdmin
    .from('staff_members')
    .select('id, account_type')
    .eq('id', vendorStaffId)
    .single()

  if (targetErr || !target || target.account_type !== 'vendor') {
    return NextResponse.json({ error: 'Vendor account not found' }, { status: 404 })
  }

  if (active) {
    const { error } = await supabaseAdmin
      .from('module_access')
      .upsert(
        {
          staff_id: vendorStaffId,
          module_key: 'task-manager',
          tier: 'user',
          granted_by: session!.sid === 'super-admin' ? null : session!.sid,
          granted_at: new Date().toISOString(),
        },
        { onConflict: 'staff_id,module_key' }
      )
    if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  } else {
    const { error } = await supabaseAdmin
      .from('module_access')
      .delete()
      .eq('staff_id', vendorStaffId)
      .eq('module_key', 'task-manager')
    if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  }

  return NextResponse.json({ ok: true, vendor_staff_id: vendorStaffId, task_manager_active: active })
}
