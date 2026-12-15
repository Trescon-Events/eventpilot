/*
  Salary access gate — shared auth helper for every /api/hr/salary/*, /api/hr/payroll-*, and
  /api/events/commercial/{staff-costs,executive,readiness} endpoint (anything built from salary).

  Policy (Madhu, 13 Dec 2026): ONLY Board members plus people a Board member has added by name
  (see app/lib/finance/salary-access.ts). Admins, the old 'finance' role and the HR / Finance
  departments get NOTHING here. Checked against the database on every call, not the session cookie.

  (The function keeps its old name so existing routes did not need to change.)
*/
import { NextRequest, NextResponse } from 'next/server'
import { supabaseAdmin } from '@/app/lib/supabase'
import { isAdminRoleSet } from '@/app/lib/access/access-roles'
import { hasSalaryAccess } from '@/app/lib/finance/salary-access'
import { getSession as verifiedGetSession } from '@/app/lib/access/session'

export type FinanceSession = {
  sid:   string
  adm:   boolean
  roles: string[]
  dept:  string
  jl?:   string
  name?: string
}

type Ok = { ok: true; session: FinanceSession }
type Fail = { ok: false; res: NextResponse }

/*
  Read the platform session cookie. Same shape used everywhere else in the
  app (parseSession in middleware.ts).
*/
function parseSession(req: NextRequest): FinanceSession | null {
  // Signature-verified (2026-09-25 cookie sweep) — never decode tcs_session by hand.
  const v = verifiedGetSession(req)
  if (!v) return null
  const p = v as unknown as Record<string, unknown>
  return {
    sid:   String(p.sid ?? ''),
    adm:   Boolean(p.adm),
    roles: Array.isArray(p.roles) ? (p.roles as string[]) : [],
    dept:  String(p.dept ?? ''),
    jl:    p.jl ? String(p.jl) : undefined,
    name:  p.name ? String(p.name) : undefined,
  }
}

/*
  Standard 401 (no session) and 403 (session but not authorised) shapes.
  Consumers destructure { ok, session, res } — if !ok, return res immediately.
*/
export async function requireFinanceAccess(req: NextRequest): Promise<Ok | Fail> {
  const session = parseSession(req)
  if (!session?.sid) {
    return { ok: false, res: NextResponse.json({ error: 'Not authenticated' }, { status: 401 }) }
  }

  if (!(await hasSalaryAccess(session.sid))) {
    return { ok: false, res: NextResponse.json({ error: 'Forbidden — salary access is limited to the Board and people they have added' }, { status: 403 }) }
  }

  // If the session doesn't carry name (older cookies), backfill for the audit log.
  if (!session.name) {
    const { data } = await supabaseAdmin
      .from('staff_members')
      .select('name')
      .eq('id', session.sid)
      .maybeSingle()
    session.name = data?.name ?? undefined
  }

  return { ok: true, session }
}

/*
  Insert a row into salary_access_log after auth passes. Never throws — audit
  should never take down the endpoint. Silently no-ops if the table isn't
  created yet (during rollout window).

  action:   'read' | 'write' | 'bulk_write' | 'summary_read'
  target:   staff_id being accessed (nullable for aggregate/bulk endpoints)
  route:    request URL pathname (e.g. '/api/hr/salary')
*/
export async function logFinanceAccess(
  session: FinanceSession,
  action: 'read' | 'write' | 'bulk_write' | 'summary_read',
  route: string,
  target: string | null = null,
): Promise<void> {
  try {
    await supabaseAdmin.from('salary_access_log').insert({
      actor_id:        session.sid,
      actor_name:      session.name ?? null,
      target_staff_id: target,
      action,
      route,
      is_admin:        session.adm === true || isAdminRoleSet(session.roles),
    })
  } catch {
    /* audit failures never block the response */
  }
}
