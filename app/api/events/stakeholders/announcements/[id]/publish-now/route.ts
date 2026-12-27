import { NextRequest, NextResponse } from 'next/server'
import { supabaseAdmin } from '@/app/lib/supabase'
import { getSession } from '@/app/lib/access/session'
import { checkCanPublish, publishAnnouncement, PublishValidationError } from '@/app/lib/events/social-publish'

/* POST /api/events/stakeholders/announcements/[id]/publish-now
   Body: { postiz_channel_ids: string[] }
   Same as schedule, but omits scheduledFor for immediate publish via
   HubSpot. Same approval gate — see checkCanPublish. Publishes as the signed-in person and stamps scheduled_by
   (the live progress modal gives up after ~88s; the sync-status cron then resolves the post with that person's sign-in). */
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const body = await req.json().catch(() => null) as { postiz_channel_ids?: string[] } | null
  if (!body?.postiz_channel_ids?.length) {
    return NextResponse.json({ error: 'postiz_channel_ids required' }, { status: 400 })
  }

  const { data: existing } = await supabaseAdmin.from('stakeholder_announcements').select('event_id, status').eq('id', id).single()
  if (!existing) return NextResponse.json({ error: 'Announcement not found' }, { status: 404 })

  const permCheck = await checkCanPublish(req, existing.event_id, id, existing.status)
  if (!permCheck.ok) return NextResponse.json({ error: permCheck.message }, { status: 422 })

  const session = getSession(req)
  if (!session?.sid || session.sid === 'super-admin') return NextResponse.json({ error: 'Sign in with your own EventPilot account to publish — posts go out under your HubSpot name.' }, { status: 403 })
  try {
    const data = await publishAnnouncement(id, body.postiz_channel_ids, null, session.sid)
    return NextResponse.json(data)
  } catch (e) {
    if (e instanceof PublishValidationError) return NextResponse.json({ error: e.message, code: e.code }, { status: e.status })
    const message = 'Failed to publish via HubSpot'
    console.error('[publish-now] publish failed:', e instanceof Error ? `${e.name}: ${e.message}` : String(e))
    return NextResponse.json({ error: message }, { status: 502 })
  }
}
