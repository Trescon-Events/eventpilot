/*
  Who may see salary, payroll and anything built from salary (staff costs, the executive view).

  Rule (Madhu, 13 Dec 2026): ONLY Board members, plus specific extra people a Board member adds.
  Nobody else. Being an admin, holding the old 'finance' role, or being in the HR or Finance department
  gives NOTHING here.

    Board member  = an active 'board_approver' row in fp_role_assignments
    Extra person  = an active row in hr_salary_access_grants

  Always read from the database (never from the session cookie), so removing someone takes effect at once.
  middleware.ts runs on the Edge with no database, so it cannot enforce this; the page layouts
  (app/hr/salary/layout.tsx, app/hr/payroll/layout.tsx) and every API route call these helpers instead.
*/
import { supabaseAdmin } from '@/app/lib/supabase'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

async function isActiveInternalStaff(staffId: string): Promise<boolean> {
  const { data } = await supabaseAdmin.from('staff_members').select('is_active, account_type').eq('id', staffId).maybeSingle()
  return !!data && data.is_active !== false && data.account_type !== 'vendor'
}

export async function isBoardMember(staffId: string | undefined | null): Promise<boolean> {
  if (!staffId || !UUID.test(staffId)) return false
  if (!(await isActiveInternalStaff(staffId))) return false
  const { data } = await supabaseAdmin.from('fp_role_assignments').select('id')
    .eq('staff_id', staffId).eq('role', 'board_approver').eq('active', true).limit(1)
  return !!data?.length
}

export async function hasSalaryAccess(staffId: string | undefined | null): Promise<boolean> {
  if (!staffId || !UUID.test(staffId)) return false
  if (!(await isActiveInternalStaff(staffId))) return false
  const [board, grant] = await Promise.all([
    supabaseAdmin.from('fp_role_assignments').select('id').eq('staff_id', staffId).eq('role', 'board_approver').eq('active', true).limit(1),
    supabaseAdmin.from('hr_salary_access_grants').select('id').eq('staff_id', staffId).eq('active', true).limit(1),
  ])
  return !!board.data?.length || !!grant.data?.length
}
