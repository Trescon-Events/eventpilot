import { NextRequest, NextResponse } from 'next/server'
import { runStaffPortalSync } from '@/app/lib/staff-portal/run-sync'
import { getSession } from '@/app/lib/access/session'
import { supabaseAdmin } from '@/app/lib/supabase'

/* POST /api/staff-portal-sync — manual trigger (admin dashboard / HR page
   "Sync from Staff Portal" buttons). Auth: a signature-verified session that is
   admin, HR, OR holds the narrow `staff_portal_sync` grant (staff_members.tool_grants,
   Dec 2026 — for the Finance Portal builder, who must not be admin or HR). The grant
   is read from the database on every call. It lets someone press the button and
   nothing else. (A shared admin_code was removed 2026-09-25.)
   GET answers "may I press it?" for showing the button.
   Actual sync logic lives in app/lib/staff-portal/run-sync.ts, shared with the cron
   trigger at app/api/cron/staff-portal-sync so the two paths can't drift. */

async function mayRunSync(req: NextRequest): Promise<{ ok: true } | { ok: false; res: NextResponse }> {
  const session = getSession(req)
  if (!session) return { ok: false, res: NextResponse.json({ error: 'Unauthorised' }, { status: 401 }) }
  if (session.adm || session.dept === 'HR') return { ok: true }
  const { data } = await supabaseAdmin.from('staff_members').select('tool_grants').eq('id', session.sid).maybeSingle()
  if ((data?.tool_grants as Record<string, boolean> | null)?.staff_portal_sync === true) return { ok: true }
  return { ok: false, res: NextResponse.json({ error: 'Admin, HR or Staff Portal sync permission only' }, { status: 403 }) }
}

export async function GET(req: NextRequest) {
  const g = await mayRunSync(req)
  return NextResponse.json({ allowed: g.ok })
}

export async function POST(req: NextRequest) {
  const g = await mayRunSync(req)
  if (!g.ok) return g.res

  try {
    const result = await runStaffPortalSync()
    return NextResponse.json(result)
  } catch (e: any) {
    return NextResponse.json({ error: e?.message ?? 'Sync failed' }, { status: 500 })
  }
}
