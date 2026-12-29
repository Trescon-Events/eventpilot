import { NextRequest, NextResponse } from 'next/server'
import { requireSmartData, type Need } from './access'
import { canSee, loadRequest, type RequestRow } from './requests'
import type { Abilities } from './roles'

export const bad = (error: string, status = 400) => NextResponse.json({ error }, { status })
export type Who = { staffId: string; can: Abilities }

/** Role check first, then the work. An unexpected failure is logged and told in plain words, never as a stack trace. */
export async function guarded(req: NextRequest, need: Need, work: (who: Who) => Promise<NextResponse>): Promise<NextResponse> {
  const who = await requireSmartData(req, need)
  if ('error' in who) return who.error
  try { return await work(who) }
  catch (e) { console.error('[smart-data]', req.nextUrl.pathname, e); return bad('Something went wrong. Nothing was lost. Try again.', 500) }
}

/** The same for one request. Someone who may not see it is told it does not exist. */
export const withRequest = (req: NextRequest, params: Promise<{ id: string }>, work: (who: Who, r: RequestRow) => Promise<NextResponse>) => guarded(req, 'request', async who => {
  const r = await loadRequest((await params).id)
  return r && canSee(r, who.staffId, who.can) ? work(who, r) : bad('This request was not found.', 404)
})
export const mayWork = (who: Who, r: RequestRow) => who.can.lead || (who.can.drt && r.assignee_id === who.staffId)
/** Why this person may not change the list now, or null. */
export const listClosed = (who: Who, r: RequestRow): NextResponse | null =>
  !mayWork(who, r) ? bad('Only the DRT member on this request, or the DRT lead, can change the list.', 403)
    : r.side === 'cancelled' ? bad('This request was cancelled.', 409)
      : !['submitted', 'assigned', 'building'].includes(r.stage) || r.side === 'on_hold' ? bad('The list cannot be changed at this stage.', 409) : null
