import { supabaseAdmin } from '@/app/lib/supabase'
import type { TcsSession } from '@/app/lib/access/session'
import { isSuperAdminEmail } from '@/app/lib/access/super-admin'
import { abilitiesOf, type Abilities, type Role } from './roles'
import { getSettings } from './settings'

/* Every Smart Data page and API route asks here (PRD 9.4). The person is read from the database on each request,
   so someone who has left or changed role loses access at once. Vendor logins are always refused. */
export async function getAbilities(s: Pick<TcsSession, 'sid' | 'vt'> | null | undefined): Promise<Abilities | null> {
  if (!s?.sid || s.vt) return null
  const [{ data: staff }, { data: roles }, settings] = await Promise.all([
    supabaseAdmin.from('staff_members').select('email, department, is_active, account_type').eq('id', s.sid).maybeSingle(),
    supabaseAdmin.from('ld_roles').select('role').eq('staff_id', s.sid),
    getSettings(),
  ])
  if (!staff) return null
  const a = abilitiesOf({
    staffId: s.sid, active: !!staff.is_active, internal: staff.account_type === 'internal', department: staff.department,
    superAdmin: isSuperAdminEmail(staff.email), roles: (roles ?? []).map(r => r.role as Role), isBackup: settings.backupManagerId === s.sid,
  })
  return a.lookup ? a : null
}
