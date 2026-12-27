import { NextRequest, NextResponse } from 'next/server'
import { getSession } from '@/app/lib/access/session'
import { hasEventPermission } from '@/app/lib/access/event-access'
import { listChannels } from '@/app/lib/hubspot/social/publisher'
import { getEventChannels, setEventChannels, type EventChannel } from '@/app/lib/hubspot/social/event-channels'

/* GET /api/events/hubspot-channels?event_id=X → { selected, available | null, problem }
     selected  = the channels saved for this event; available = every channel the CALLER can see in HubSpot (their sign-in), so the picker offers real ones.
   PUT /api/events/hubspot-channels?event_id=X { channels: [{id}] } → saves the event's channels (validated against the caller's HubSpot list).
   Permission: sae.integrations.manage (or admin) — same as the other Integrations cards. */

async function gate(req: NextRequest) {
  const eventId = req.nextUrl.searchParams.get('event_id')
  if (!eventId) return { error: NextResponse.json({ error: 'event_id required' }, { status: 400 }) }
  const session = getSession(req)
  if (!session) return { error: NextResponse.json({ error: 'Not signed in' }, { status: 401 }) }
  if (!session.adm && !(await hasEventPermission(session.sid, eventId, 'sae.integrations.manage'))) return { error: NextResponse.json({ error: 'Not authorized.' }, { status: 403 }) }
  return { eventId, session }
}

export async function GET(req: NextRequest) {
  const g = await gate(req); if ('error' in g) return g.error
  const selected = await getEventChannels(g.eventId)
  const r = await listChannels(g.session.sid)
  if (!r.ok) return NextResponse.json({ selected, available: null, problem: { code: r.code, message: r.message } })
  return NextResponse.json({ selected, available: r.channels.filter(c => c.active).map(c => ({ id: c.id, network: c.network, name: c.name, handle: c.handle, canPublish: c.canPublish })), problem: null })
}

export async function PUT(req: NextRequest) {
  const g = await gate(req); if ('error' in g) return g.error
  const body = await req.json().catch(() => null) as { channels?: { id?: string }[] } | null
  const ids = [...new Set((body?.channels ?? []).map(c => c.id).filter((x): x is string => typeof x === 'string'))]
  const r = await listChannels(g.session.sid)
  if (!r.ok) return NextResponse.json({ error: r.message }, { status: 409 })
  const byId = new Map(r.channels.map(c => [c.id, c]))
  const chosen: EventChannel[] = []
  for (const id of ids) { const c = byId.get(id); if (!c) return NextResponse.json({ error: 'One of those channels is not visible in your HubSpot account.' }, { status: 400 }); chosen.push({ id: c.id, network: c.network, name: c.name, handle: c.handle }) }
  await setEventChannels(g.eventId, chosen, g.session.sid)
  return NextResponse.json({ ok: true, selected: chosen })
}
