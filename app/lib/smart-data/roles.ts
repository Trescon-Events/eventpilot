// PRD 2.2. Pure: what a person may do, given their staff record, their ld_roles rows and the backup-manager setting.
export type Role = 'lookup' | 'requester' | 'drt_member' | 'drt_lead' | 'admin'
export const ROLES: Role[] = ['lookup', 'requester', 'drt_member', 'drt_lead', 'admin']
export const AUTO_REQUESTER_DEPARTMENT = 'Marketing'

export interface Who { staffId: string; active: boolean; internal: boolean; department: string | null; superAdmin: boolean; roles: Role[]; isBackup: boolean }
export interface Abilities { lookup: boolean; request: boolean; drt: boolean; lead: boolean; admin: boolean; /** may approve in place of a requester who is away */ cover: boolean; /** may say which HubSpot target belongs to an event: DRT, Marketing, module admins */ link: boolean }

export function abilitiesOf(w: Who): Abilities {
  if (!w.active || !w.internal) return { lookup: false, request: false, drt: false, lead: false, admin: false, cover: false, link: false }
  const admin = w.superAdmin || w.roles.includes('admin')
  const lead = admin || w.isBackup || w.roles.includes('drt_lead')
  const drt = lead || w.roles.includes('drt_member')
  const request = drt || w.roles.includes('requester') || w.department === AUTO_REQUESTER_DEPARTMENT
  return { lookup: request || w.roles.includes('lookup'), request, drt, lead, admin, cover: admin || w.isBackup, link: drt || w.department === AUTO_REQUESTER_DEPARTMENT }
}
