import { NextResponse } from 'next/server'
import { supabaseAdmin } from '@/app/lib/supabase'
import { sandboxOn, SANDBOX_EMAIL_SUFFIX } from '@/app/lib/access/sandbox'

// GET /api/auth/sandbox/personas — fake test people for the sandbox login list.
// 404 unless sandbox mode is on (see app/lib/access/sandbox.ts).
export async function GET() {
  if (!sandboxOn()) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  const { data } = await supabaseAdmin
    .from('staff_members')
    .select('id, name, email, department, role')
    .ilike('email', `%${SANDBOX_EMAIL_SUFFIX}`)
    .eq('access_enabled', true)
    .order('name')
  const { data: roles } = await supabaseAdmin
    .from('fp_role_assignments').select('staff_id, role').is('ended_at', null)
  const byStaff = new Map<string, string[]>()
  for (const r of roles ?? []) byStaff.set(r.staff_id, [...(byStaff.get(r.staff_id) ?? []), r.role])
  return NextResponse.json({
    personas: (data ?? []).map(p => ({ id: p.id, name: p.name, department: p.department, role: p.role, finance_roles: byStaff.get(p.id) ?? [] })),
  })
}
