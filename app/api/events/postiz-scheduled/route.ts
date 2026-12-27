import { NextRequest, NextResponse } from 'next/server'
import { getSession } from '@/app/lib/access/session'
import { listPosts } from '@/app/lib/hubspot/social/publisher'
import { NETWORK_IDENTIFIER } from '@/app/lib/events/social-publish'

/* GET /api/events/postiz-scheduled?event_id=X&channel_ids=id1,id2
   "What else is already scheduled on these channels" — read-only, so a producer can avoid clashing with other posts when picking a time.
   (Name kept so the screens did not change — it now reads the HubSpot social calendar, with the signed-in person's HubSpot sign-in.)
   Window: now minus 14 days through +90 days, so "this week, including earlier today" and a page back are covered. */
export async function GET(req: NextRequest) {
  const channelIdsParam = req.nextUrl.searchParams.get('channel_ids')
  if (!req.nextUrl.searchParams.get('event_id') || !channelIdsParam) return NextResponse.json({ error: 'event_id and channel_ids required' }, { status: 400 })
  const channelIds = [...new Set(channelIdsParam.split(',').map(s => s.trim()).filter(Boolean))]
  if (channelIds.length === 0) return NextResponse.json({ posts: [] })
  const session = getSession(req)
  if (!session?.sid || session.sid === 'super-admin') return NextResponse.json({ posts: [], error: 'Sign in with your own account to see other scheduled posts.' })

  const r = await listPosts(session.sid, {
    channelIds, startDate: new Date(Date.now() - 14 * 86400_000).toISOString(), endDate: new Date(Date.now() + 90 * 86400_000).toISOString(),
  })
  // Best-effort — a HubSpot hiccup (or no connection yet) must not block the scheduling UI; it just means "can't show other posts right now".
  if (!r.ok) return NextResponse.json({ posts: [], error: r.code === 'not_connected' || r.code === 'needs_reconnect' ? 'Connect HubSpot to see other scheduled posts.' : 'Could not load other scheduled posts right now.', code: r.code })

  const posts = r.posts
    .filter(p => p.status === 'scheduled' || p.status === 'published' || p.status === 'publishing')
    .map(p => ({
      id: p.guid, channel_id: p.channelId, channel_name: p.channelName,
      channel_identifier: NETWORK_IDENTIFIER[p.network] ?? p.network.toLowerCase(), channel_picture: null as string | null,
      state: p.status === 'published' ? 'PUBLISHED' : 'QUEUE', publish_date: p.publishAt,
      content_preview: (p.content ?? p.title ?? '').replace(/\s+/g, ' ').trim().slice(0, 140),
    }))
    .sort((a, b) => (a.publish_date ?? '').localeCompare(b.publish_date ?? ''))
  return NextResponse.json({ posts })
}
