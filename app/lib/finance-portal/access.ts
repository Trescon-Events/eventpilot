/*
  Finance Portal permissions — the ONE place every /api/finance/* route and /finance page asks "may this person?".
  PRD: docs/build_suggestions/finance-portal.md section 2.

  Roles live in fp_role_assignments (a finance admin or Board member assigns them). Everyone signed in is a
  Requester without any row. Madhu (the fixed Super Admin, app/lib/access/super-admin.ts) is the Platform owner:
  he passes every check below by default.

  Read from the DATABASE on every call, never from the session cookie, so a removed role stops working at once.
  Vendor logins and deactivated staff never pass anything.

  SALARY is a separate, stricter rule (app/lib/finance/salary-access.ts): a Finance Portal role, even
  finance admin, gives nothing there. Only `board_approver` overlaps, on purpose.
*/
import { NextRequest, NextResponse } from 'next/server'
import { supabaseAdmin } from '@/app/lib/supabase'
import { getSession } from '@/app/lib/access/session'
import { isSuperAdminEmail } from '@/app/lib/access/super-admin'

export const FP_ROLES = ['finance_admin', 'finance_reviewer', 'payer', 'finance_viewer', 'board_approver', 'budget_owner'] as const
export type FpRole = (typeof FP_ROLES)[number]

export const FP_ROLE_LABEL: Record<FpRole, string> = {
  finance_admin: 'Finance admin',
  finance_reviewer: 'Finance reviewer',
  payer: 'Payer',
  finance_viewer: 'Finance viewer',
  board_approver: 'Board approver',
  budget_owner: 'Budget owner',
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
export const isUuid = (v: unknown): v is string => typeof v === 'string' && UUID.test(v)

export interface FpContext {
  staffId: string
  name: string
  email: string
  /** staff_members.office_id (dubai / bangalore / manipal / mangalore) — used to scope some views. */
  officeId: string | null
  /** Madhu: passes every Finance Portal check. */
  isOwner: boolean
  roles: ReadonlySet<FpRole>
  /** Offices a finance reviewer covers. 'all' = a reviewer row with no office. */
  reviewerOffices: ReadonlySet<string> | 'all'
}

export async function loadFpContext(staffId: string | null | undefined): Promise<FpContext | null> {
  if (!isUuid(staffId)) return null
  const { data: s } = await supabaseAdmin.from('staff_members')
    .select('id, name, email, office_id, is_active, account_type').eq('id', staffId).maybeSingle()
  if (!s || s.is_active === false || s.account_type === 'vendor') return null

  const { data: rows } = await supabaseAdmin.from('fp_role_assignments')
    .select('role, office_code').eq('staff_id', staffId).eq('active', true)
  const roles = new Set<FpRole>()
  const offices = new Set<string>()
  let allOffices = false
  for (const r of rows ?? []) {
    if (!(FP_ROLES as readonly string[]).includes(r.role)) continue
    roles.add(r.role as FpRole)
    if (r.role === 'finance_reviewer') { if (r.office_code) offices.add(r.office_code); else allOffices = true }
  }
  return {
    staffId: s.id, name: s.name ?? '', email: s.email ?? '', officeId: s.office_id ?? null,
    isOwner: isSuperAdminEmail(s.email), roles, reviewerOffices: allOffices ? 'all' : offices,
  }
}

/* ── Permission questions (section 2.2). Pure functions of the context. ── */
export const can = {
  /** Set rates, rules, expense types, roles (except Board), subscriptions; build the run; see everything. */
  financeAdmin: (c: FpContext) => c.isOwner || c.roles.has('finance_admin'),
  /** Board actions: approve, hold, reject, ask. Madhu can act as Board by default (PRD 2.2). */
  boardAct: (c: FpContext) => c.isOwner || c.roles.has('board_approver'),
  /** Assigning or ending the Board role also grants SALARY access, so only an actual Board member may do it. */
  boardMember: (c: FpContext) => c.roles.has('board_approver'),
  /** Mark paid and upload proof. A finance admin permission that is given separately. */
  payer: (c: FpContext) => c.isOwner || c.roles.has('payer'),
  /** Finance check for requests of this office (null = corporate / no office). */
  reviewOffice: (c: FpContext, office: string | null) =>
    c.isOwner || c.roles.has('finance_admin') ||
    (c.roles.has('finance_reviewer') && (c.reviewerOffices === 'all' || (!!office && c.reviewerOffices.has(office)))),
  anyReviewer: (c: FpContext) => c.isOwner || c.roles.has('finance_admin') || c.roles.has('finance_reviewer'),
  /** See every request and every report (no actions). */
  seeAll: (c: FpContext) => c.isOwner || c.roles.has('finance_admin') || c.roles.has('finance_viewer') || c.roles.has('board_approver'),
  /** Audit log: finance admins, the Board and Madhu. */
  auditLog: (c: FpContext) => c.isOwner || c.roles.has('finance_admin') || c.roles.has('board_approver'),
  /** The company-wide Overview dashboard and reports without a scope. */
  overview: (c: FpContext) => c.isOwner || c.roles.has('finance_admin') || c.roles.has('finance_viewer') || c.roles.has('board_approver') || c.roles.has('finance_reviewer'),
}

type Ok = { ok: true; ctx: FpContext }
type Fail = { ok: false; res: NextResponse }

/** Every /api/finance/* route (new ones) starts with this. `allow` omitted = any signed-in staff member (a Requester). */
export async function requireFp(req: NextRequest, allow?: (c: FpContext) => boolean, denied = 'Forbidden'): Promise<Ok | Fail> {
  const session = getSession(req)
  if (!session?.sid) return { ok: false, res: NextResponse.json({ error: 'Not authenticated' }, { status: 401 }) }
  const ctx = await loadFpContext(session.sid)
  if (!ctx) return { ok: false, res: NextResponse.json({ error: 'Forbidden' }, { status: 403 }) }
  if (allow && !allow(ctx)) return { ok: false, res: NextResponse.json({ error: denied }, { status: 403 }) }
  return { ok: true, ctx }
}
