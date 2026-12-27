import { NextRequest, NextResponse } from 'next/server'
import { getEventChannels } from '@/app/lib/hubspot/social/event-channels'
import { NETWORK_IDENTIFIER } from '@/app/lib/events/social-publish'

/* GET /api/events/postiz-channels?event_id=X
   (Name kept so the announcement screens did not need to change — it now returns the event's HubSpot social channels,
   chosen on the event's Integrations page.) Same shape the pickers always used: { id, name, identifier, picture, disabled }.
   Whether the signed-in person may post to each one is checked when they publish. */
export async function GET(req: NextRequest) {
  const eventId = req.nextUrl.searchParams.get('event_id')
  if (!eventId) return NextResponse.json({ error: 'event_id required' }, { status: 400 })
  const chans = await getEventChannels(eventId)
  return NextResponse.json({
    channels: chans.map(c => ({ id: c.id, name: c.name, identifier: NETWORK_IDENTIFIER[c.network] ?? c.network.toLowerCase(), picture: null, disabled: false, profile: c.handle || null })),
  })
}
