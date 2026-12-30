import { NextRequest, NextResponse } from 'next/server'
import { authBatch } from '@/app/lib/proposals/server'
import { isEventProducer, ownersOf, recipientSids } from '@/app/lib/proposals/owners'
import type { TcsSession } from '@/app/lib/access/session'
import { getAbilities } from '@/app/lib/smart-data/abilities'
import { sendSpeakers, speakerView } from '@/app/lib/smart-data/speakers'

/* Approved speakers and the Data Research Team, for the producer. Kept apart from the drop's own data on purpose: contact details never travel with anything the client's page uses.
   GET  → each approved speaker's state, how many are not sent yet, and (owners and the sender only) their contact details
   Who may send: an assigned producer of the event, or a Smart Data requester who owns the drop. A producer without the Requester role can send, and nothing more: they cannot open, change or approve the request.
   POST { targetValues } → one data request for those not sent yet */
async function access(batch: { id: string; event_id: string }, session: TcsSession) {
  const [can, producer, o] = await Promise.all([session.vt ? null : getAbilities(session), session.vt ? false : isEventProducer(batch.event_id, session.sid), ownersOf(batch.id)])
  return { can, maySend: producer || (!!can?.request && (!!session.adm || !o.owner || recipientSids(o).includes(session.sid))), mayOpen: !!can?.request }
}
type Ctx = { params: Promise<{ id: string }> }
const fail = (e: unknown) => { console.error('[speaker-proposals drt]', e); return NextResponse.json({ error: 'Something went wrong. Nobody is sent twice, so you can try again.' }, { status: 500 }) }

export async function GET(req: NextRequest, { params }: Ctx) {
  const a = await authBatch(req, (await params).id, 'view'); if ('error' in a) return a.error
  try {
    const { can, maySend, mayOpen } = await access(a.batch, a.session)
    return NextResponse.json({ ...(await speakerView(a.batch, a.session.sid, !!can?.drt)), maySend, mayOpen }, { headers: { 'Cache-Control': 'no-store' } })
  } catch (e) { return fail(e) }
}
export async function POST(req: NextRequest, { params }: Ctx) {
  const a = await authBatch(req, (await params).id, 'edit'); if ('error' in a) return a.error
  try {
    if (!(await access(a.batch, a.session)).maySend) return NextResponse.json({ error: 'Only a producer assigned to this event, or an owner of this drop with the Requester role in Smart Data, can send its speakers.' }, { status: 403 })
    const b = await req.json().catch(() => ({})) as { targetValues?: unknown }, r = await sendSpeakers(a.batch, a.session.sid, b.targetValues)
    return 'error' in r ? NextResponse.json({ error: r.error }, { status: 409 }) : NextResponse.json(r)
  } catch (e) { return fail(e) }
}
