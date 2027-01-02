import { supabaseAdmin } from '@/app/lib/supabase'
import { hasModuleAccess } from '@/app/lib/access/module-access'
import type { TcsSession } from '@/app/lib/access/session'

/* Website Admin access. Three levels, highest wins:
   - 'admin'    : platform admins (session.adm)
   - 'approver' : listed for THIS event in website_admin_approvers (chosen by name in the Access tab; differs per event/site)
   - 'editor'   : module_access 'website-admin' (any tier) — marketing / web dev staff
   Re-checked against the database on every call (the session cookie caches roles for up to 30 days, so it is never trusted for approvals). */

export const WEBSITE_MODULE_KEY = 'website-admin'
export type WebsiteRole = 'admin' | 'approver' | 'editor'

export async function isApprover(staffId: string | null | undefined, eventId: string): Promise<boolean> {
  if (!staffId) return false
  const { data } = await supabaseAdmin.from('website_admin_approvers').select('id').eq('event_id', eventId).eq('staff_id', staffId).maybeSingle()
  return !!data
}

export async function websiteRole(session: TcsSession | null, eventId: string): Promise<WebsiteRole | null> {
  if (!session || session.vt) return null
  if (session.adm) return 'admin'
  if (await isApprover(session.sid, eventId)) return 'approver'
  if (await hasModuleAccess(session.sid, WEBSITE_MODULE_KEY, 'user')) return 'editor'
  return null
}

export const canApprove = (role: WebsiteRole | null) => role === 'admin' || role === 'approver'
/* Who approves and who is told: admins and this site's approvers, so the two people who look after the websites can hand their role over themselves (Madhu, 1 Jan 2027). The last approver can never be removed: access-store.ts. */
export const canManageAccess = (role: WebsiteRole | null) => role === 'admin' || role === 'approver'

/* Code access (who may edit the site's GitHub repo): admins and this site's approvers. Lohith and Madhu use it; nobody needs to open GitHub. */
export const canManageCodeAccess = (role: WebsiteRole | null) => role === 'admin' || role === 'approver'
