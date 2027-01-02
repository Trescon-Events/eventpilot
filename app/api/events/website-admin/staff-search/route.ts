import { NextRequest, NextResponse } from 'next/server'
import { supabaseAdmin } from '@/app/lib/supabase'
import { getSession } from '@/app/lib/access/session'
import { websiteRole, canManageAccess } from '@/app/lib/website-admin/access'

/* GET /api/events/website-admin/staff-search?event_id=X&q=fou — type-ahead for choosing approvers and people to tell. Admins and this site's approvers. Returns just name, email and department
   (deliberately NOT the full staff record that /api/staff-list returns). */
export async function GET(req: NextRequest) {
  const eventId = req.nextUrl.searchParams.get('event_id') ?? ''
  const q = (req.nextUrl.searchParams.get('q') ?? '').trim().replace(/[%,()*]/g, ' ').slice(0, 60)
  if (!/^[0-9a-f-]{36}$/i.test(eventId)) return NextResponse.json({ error: 'event_id required' }, { status: 400 })
  if (!canManageAccess(await websiteRole(getSession(req), eventId))) return NextResponse.json({ error: 'Not authorized.' }, { status: 403 })
  if (q.length < 2) return NextResponse.json({ staff: [] })
  const { data, error } = await supabaseAdmin.from('staff_members').select('id, name, email, department')
    .eq('access_enabled', true).or(`name.ilike.%${q}%,email.ilike.%${q}%`).order('name').limit(12)
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  return NextResponse.json({ staff: data ?? [] })
}
