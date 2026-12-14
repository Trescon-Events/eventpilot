import { NextRequest, NextResponse } from 'next/server'
import { supabaseAdmin } from '@/app/lib/supabase'
import { sessionCookieOptions } from '@/app/lib/access/session-cookie'
import { isAdminRoleSet } from '@/app/lib/access/access-roles'
import { encodeSession } from '@/app/lib/access/session'
import { sandboxOn, SANDBOX_EMAIL_SUFFIX } from '@/app/lib/access/sandbox'

// POST /api/auth/sandbox/login { staff_id } — sign in as a fake test person.
// 404 unless sandbox mode is on; refuses anyone whose email is not @example.invalid.
export async function POST(req: NextRequest) {
  if (!sandboxOn()) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  const body = await req.json().catch(() => ({}))
  const id = typeof body?.staff_id === 'string' ? body.staff_id : ''
  if (!id) return NextResponse.json({ error: 'staff_id required' }, { status: 400 })

  const { data: s } = await supabaseAdmin
    .from('staff_members')
    .select('id, email, department, job_level, access_enabled, access_roles, account_type')
    .eq('id', id).maybeSingle()
  if (!s || !(s.email ?? '').toLowerCase().endsWith(SANDBOX_EMAIL_SUFFIX) || !s.access_enabled) {
    return NextResponse.json({ error: 'Not a sandbox person' }, { status: 403 })
  }
  // Never grant super_admin through the sandbox.
  const roles = ((s.access_roles ?? ['standard']) as string[]).filter(r => r !== 'super_admin')
  const res = NextResponse.json({ ok: true, next: '/finance' })
  res.cookies.set('tcs_session', encodeSession({
    sid: s.id, jl: s.job_level ?? 'staff', adm: isAdminRoleSet(roles),
    dept: s.department ?? '', roles, vt: s.account_type === 'vendor',
  }), sessionCookieOptions(60 * 60 * 12))
  return res
}
