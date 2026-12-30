import { NextRequest, NextResponse } from 'next/server'
import { bad, guarded } from '@/app/lib/smart-data/guarded'
import { audit } from '@/app/lib/smart-data/requests'
import { addValue, sendField } from '@/app/lib/smart-data/fields'
import { isSuperAdminStaff } from '@/app/lib/access/super-admin'
import { allLinks, confirmLink, dropLink, findPlace, heldEvents, places, releaseHold, setNone, suggestLinks, targetValues } from '@/app/lib/smart-data/event-targets'
import { applyWaiting, confirmedFor, waitingCounts } from '@/app/lib/smart-data/targets'
import { targetsFor } from '@/app/lib/smart-data/target-rules'

/* Events and targets (PRD phase 2A, 2.1), for DRT, Marketing and module admins. */
export const GET = (req: NextRequest) => guarded(req, 'link', async who => {
  const [events, links, values, held, superAdmin, waiting] = await Promise.all([places(), allLinks(), targetValues(), heldEvents(), isSuperAdminStaff(who.staffId), waitingCounts()])
  return NextResponse.json({
    superAdmin, waiting,
    events: events.filter(e => !/^zz test/i.test(e.name)).map(e => ({ ...e, fields: targetsFor(e.type), hold: held[e.id] ?? null })), links: links.filter(l => l.status !== 'rejected'),
    values: values.map(v => ({ id: v.id, field: v.field, label: v.label.trim(), active: v.active, variant: v.variant })),
  })
})
export const POST = (req: NextRequest) => guarded(req, 'link', async who => {
  const b = await req.json().catch(() => ({})) as Record<string, unknown>, me = who.staffId
  if (b.action === 'suggest') return NextResponse.json({ ok: true, n: await suggestLinks() })
  const place = await findPlace(b.kind, b.id)
  if (!place) return bad('This event was not found.', 404)
  if (b.action === 'release') {
    if (!(await isSuperAdminStaff(me))) return bad('Only the Super Admin can release this event.', 403)
    const no = await releaseHold(place.id, me)
    if (no) return bad(no)
    await audit(null, me, 'target_release', b, place.id)
    await suggestLinks()
    return NextResponse.json({ ok: true })
  }
  if ((await heldEvents())[place.id]) return bad('This event is on hold until Madhu confirms which one is right.', 409)
  let error: string | null = null, hubspot: unknown, given = 0
  const give = async (field: string, choose?: string[]) => { given += await applyWaiting(place.kind, place.id, field, choose) }
  if (b.action === 'confirm') for (const v of (Array.isArray(b.values) ? b.values : []).slice(0, 20)) { error = await confirmLink(place, v, me); if (error) break }
  else if (b.action === 'give') {   // Free or Paid for the people who were looked up before it was set
    const t = await confirmedFor(place.kind, place.id, String(b.field)), values = t.map(v => v.id).filter(v => Array.isArray(b.values) && b.values.includes(v))
    if (!values.length) return bad('Choose one of the confirmed values.')
    await give(String(b.field), values)
  } else if (b.action === 'drop') error = await dropLink(place, b.link, me)
  else if (b.action === 'none') error = await setNone(place, b.field, b.none === true, me)
  else if (b.action === 'none_left') {   // the whole event: whatever is still undecided and has no suggestion
    const mine = (await allLinks()).filter(l => (l.event_id ?? l.umbrella_id) === place.id && l.status !== 'rejected')
    for (const f of targetsFor(place.type)) if (!mine.some(l => l.field === f)) error ??= await setNone(place, f, true, me)
  } else if (b.action === 'create') {
    if (!targetsFor(place.type).includes(String(b.field))) return bad('This event does not use that target.')
    const r = await addValue(b.field, b.label, null, me)
    if ('error' in r) return bad(r.error)
    error = await confirmLink(place, r.id, me)
    hubspot = await sendField(String(b.field), { staffId: me, superAdmin: false }, null).catch(e => ({ state: 'failed', why: e instanceof Error ? e.message : 'HubSpot could not be reached.' }))
  } else return bad('Unknown action.')
  if (error) return bad(error)
  if (b.action === 'confirm' || b.action === 'create') for (const f of targetsFor(place.type)) await give(f)
  await audit(null, me, `target_${b.action}`, b, place.kind === 'event' ? place.id : null)
  return NextResponse.json({ ok: true, hubspot, given })
})
