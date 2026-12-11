import { NextRequest, NextResponse } from 'next/server'
import { supabaseAdmin } from '@/app/lib/supabase'
import { getSession } from '@/app/lib/access/session'
import { websiteRole } from '@/app/lib/website-admin/access'
import { listVersions } from '@/app/lib/website-admin/versions'

/* GET /api/events/website-admin/activity?event_id=X — recent changes (audit) and the version history (the basis of "Restore this version"). Read-only. */
export async function GET(req: NextRequest) {
  const eventId = req.nextUrl.searchParams.get('event_id') ?? ''
  if (!/^[0-9a-f-]{36}$/i.test(eventId)) return NextResponse.json({ error: 'event_id required' }, { status: 400 })
  if (!(await websiteRole(getSession(req), eventId))) return NextResponse.json({ error: 'Not authorized.' }, { status: 403 })
  const [{ data: audit }, versions] = await Promise.all([
    supabaseAdmin.from('website_admin_audit').select('id, actor_name, action, target_type, target_id, note, created_at').eq('event_id', eventId).order('created_at', { ascending: false }).limit(100),
    listVersions(eventId, undefined, 50),
  ])
  // snapshots can be large and are not needed for the list
  return NextResponse.json({ audit: audit ?? [], versions: versions.map(v => ({ id: v.id, kind: v.kind, note: v.note, status: v.status, created_by: v.created_by, approved_by: v.approved_by, restored_from: v.restored_from, created_at: v.created_at, published_at: v.published_at })) })
}
