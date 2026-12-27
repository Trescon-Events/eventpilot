import { NextRequest, NextResponse } from 'next/server'
import { supabaseAdmin } from '@/app/lib/supabase'
import { getSession } from '@/app/lib/access/session'
import { checkCanPublish, publishAnnouncement, PublishValidationError } from '@/app/lib/events/social-publish'

/* POST /api/events/stakeholders/announcements/[id]/schedule
   Body: { scheduled_for: ISO datetime, postiz_channel_ids: string[] }
   Requires the announcement be approved (approved/approved_with_comments)
   unless the requesting staff member has sae.announcements.publish —
   see checkCanPublish's own comment.

   Publishes through HubSpot AS the signed-in person (HubSpot posts as whoever's sign-in is used), and stamps scheduled_by with them:
   the sync-status cron reads the posts back with their sign-in and emails them once every channel confirms. */
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const body = await req.json().catch(() => null) as { scheduled_for?: string; postiz_channel_ids?: string[] } | null
  if (!body?.scheduled_for || !body?.postiz_channel_ids?.length) {
    return NextResponse.json({ error: 'scheduled_for and postiz_channel_ids required' }, { status: 400 })
  }

  const { data: existing } = await supabaseAdmin.from('stakeholder_announcements').select('event_id, status').eq('id', id).single()
  if (!existing) return NextResponse.json({ error: 'Announcement not found' }, { status: 404 })

  const permCheck = await checkCanPublish(req, existing.event_id, id, existing.status)
  if (!permCheck.ok) return NextResponse.json({ error: permCheck.message }, { status: 422 })

  const session = getSession(req)
  if (!session?.sid || session.sid === 'super-admin') return NextResponse.json({ error: 'Sign in with your own EventPilot account to publish — posts go out under your HubSpot name.' }, { status: 403 })
  try {
    const data = await publishAnnouncement(id, body.postiz_channel_ids, body.scheduled_for, session.sid)
    return NextResponse.json(data)
  } catch (e) {
    if (e instanceof PublishValidationError) return NextResponse.json({ error: e.message, code: e.code }, { status: e.status })
    return NextResponse.json({ error: 'Failed to schedule via HubSpot' }, { status: 502 })
  }
}
