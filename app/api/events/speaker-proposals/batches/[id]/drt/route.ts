import { NextRequest, NextResponse } from 'next/server'
import { authBatch } from '@/app/lib/proposals/server'
import { ownersOf, recipientSids } from '@/app/lib/proposals/owners'
import { getAbilities } from '@/app/lib/smart-data/abilities'
import { sendSpeakers, speakerView } from '@/app/lib/smart-data/speakers'

/* Approved speakers and the Data Research Team, for the producer. Kept apart from the drop's own data on purpose: contact details never travel with anything the client's page uses.
   GET  → each approved speaker's state, how many are not sent yet, and (owners and the sender only) their contact details
   POST { targetValues } → one data request for those not sent yet */
type Ctx = { params: Promise<{ id: string }> }
const fail = (e: unknown) => { console.error('[speaker-proposals drt]', e); return NextResponse.json({ error: 'Something went wrong. Nobody is sent twice, so you can try again.' }, { status: 500 }) }

export async function GET(req: NextRequest, { params }: Ctx) {
  const a = await authBatch(req, (await params).id, 'view'); if ('error' in a) return a.error
  try {
    const can = await getAbilities(a.session)
    return NextResponse.json({ ...(await speakerView(a.batch, a.session.sid, !!can?.drt)), maySend: !!can?.request }, { headers: { 'Cache-Control': 'no-store' } })
  } catch (e) { return fail(e) }
}
export async function POST(req: NextRequest, { params }: Ctx) {
  const a = await authBatch(req, (await params).id, 'edit'); if ('error' in a) return a.error
  try {
    const o = await ownersOf(a.batch.id)
    if (!a.session.adm && o.owner && !recipientSids(o).includes(a.session.sid)) return NextResponse.json({ error: 'Only the drop’s owner or a co-owner can send its speakers.' }, { status: 403 })
    if (!(await getAbilities(a.session))?.request) return NextResponse.json({ error: 'You need the Requester role in Smart Data for this. A module admin can add it under Smart Data, Settings.' }, { status: 403 })
    const b = await req.json().catch(() => ({})) as { targetValues?: unknown }, r = await sendSpeakers(a.batch, a.session.sid, b.targetValues)
    return 'error' in r ? NextResponse.json({ error: r.error }, { status: 409 }) : NextResponse.json(r)
  } catch (e) { return fail(e) }
}
