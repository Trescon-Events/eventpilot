import { NextRequest, NextResponse } from 'next/server'
import { bad, guarded } from '@/app/lib/smart-data/guarded'
import { audit } from '@/app/lib/smart-data/requests'
import { addValue, sendField } from '@/app/lib/smart-data/fields'
import { allLinks, confirmLink, dropLink, findPlace, places, setNone, suggestLinks, targetsFor, targetValues } from '@/app/lib/smart-data/event-targets'

/* Events and targets (PRD phase 2A, 2.1), for DRT, Marketing and module admins. */
export const GET = (req: NextRequest) => guarded(req, 'link', async () => {
  const [events, links, values] = await Promise.all([places(), allLinks(), targetValues()])
  return NextResponse.json({
    events: events.filter(e => !/^zz test/i.test(e.name)).map(e => ({ ...e, fields: targetsFor(e.type) })), links: links.filter(l => l.status !== 'rejected'),
    values: values.map(v => ({ id: v.id, field: v.field, label: v.label.trim(), active: v.active, variant: v.variant })),
  })
})
export const POST = (req: NextRequest) => guarded(req, 'link', async who => {
  const b = await req.json().catch(() => ({})) as Record<string, unknown>, me = who.staffId
  if (b.action === 'suggest') return NextResponse.json({ ok: true, n: await suggestLinks() })
  const place = await findPlace(b.kind, b.id)
  if (!place) return bad('This event was not found.', 404)
  let error: string | null = null, hubspot: unknown
  if (b.action === 'confirm') for (const v of (Array.isArray(b.values) ? b.values : []).slice(0, 20)) { error = await confirmLink(place, v, me); if (error) break }
  else if (b.action === 'drop') error = await dropLink(place, b.link, me)
  else if (b.action === 'none') error = await setNone(place, b.field, b.none === true, me)
  else if (b.action === 'none_left') {   // the whole event: whatever is still undecided and has no suggestion
    const mine = (await allLinks()).filter(l => (l.event_id ?? l.umbrella_id) === place.id && l.status !== 'rejected')
    for (const f of targetsFor(place.type)) if (!mine.some(l => l.field === f)) error ??= await setNone(place, f, true, me)
  } else if (b.action === 'create') {
    if (!(targetsFor(place.type) as string[]).includes(String(b.field))) return bad('This event does not use that target.')
    const r = await addValue(b.field, b.label, null, me)
    if ('error' in r) return bad(r.error)
    error = await confirmLink(place, r.id, me)
    hubspot = await sendField(String(b.field), { staffId: me, superAdmin: false }, null).catch(e => ({ state: 'failed', why: e instanceof Error ? e.message : 'HubSpot could not be reached.' }))
  } else return bad('Unknown action.')
  if (error) return bad(error)
  await audit(null, me, `target_${b.action}`, b, place.kind === 'event' ? place.id : null)
  return NextResponse.json({ ok: true, hubspot })
})
