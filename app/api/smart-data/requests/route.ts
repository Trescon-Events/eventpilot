import { NextRequest, NextResponse } from 'next/server'
import { bad, guarded } from '@/app/lib/smart-data/guarded'
import { supabaseAdmin } from '@/app/lib/supabase'
import { ok } from '@/app/lib/smart-data/db'
import { countsOf, createRequest, MAX_PEOPLE } from '@/app/lib/smart-data/requests'

const PAGE = 50
const COLS = 'id, number, name, purpose, stage, side, needed_by, created_at, requester_id, assignee_id, event_id, umbrella_id, event:events(name), umbrella:event_umbrellas(name), requester:staff_members!ld_requests_requester_id_fkey(name, is_active), assignee:staff_members!ld_requests_assignee_id_fkey(name, is_active)'
type Row = { id: string; requester_id: string; assignee_id: string | null; stage: string; requester: { name: string; is_active: boolean } | null; assignee: { name: string; is_active: boolean } | null; [k: string]: unknown }

/* ?view=mine | waiting (something here needs me) | all (DRT) | owner (someone on it has left; DRT lead). ?event= limits it to one event. */
export const GET = (req: NextRequest) => guarded(req, 'request', async who => {
  const p = req.nextUrl.searchParams, view = p.get('view') ?? 'mine', event = p.get('event'), page = Math.max(0, Number(p.get('page')) || 0), me = who.staffId
  if ((view === 'all' && !who.can.drt) || (view === 'owner' && !who.can.lead)) return bad('You do not have access to this list.', 403)
  let q = supabaseAdmin.from('ld_requests').select(COLS).order('created_at', { ascending: false }).order('id')
  if (event) { if (!/^[0-9a-f-]{36}$/i.test(event)) return bad('Unknown event.'); q = q.or(`event_id.eq.${event},umbrella_id.eq.${event}`) }
  if (view === 'waiting') {
    q = q.or('side.is.null,side.eq.sent_back')
    const mine = [`and(requester_id.eq.${me},stage.in.(list_approval,final_approval))`, `and(assignee_id.eq.${me},stage.in.(assigned,building,drt_review,delivering))`]
    if (who.can.lead) mine.push('stage.eq.submitted', 'and(stage.in.(building,drt_review),assignee_id.is.null)')
    q = q.or(mine.join(','))
  } else if (view === 'owner') q = q.neq('stage', 'delivered').or('side.is.null,side.neq.cancelled')
  else if (view !== 'all') q = q.eq('requester_id', me)
  else if (p.get('open') === '1') q = q.neq('stage', 'delivered').or('side.is.null,side.neq.cancelled')
  let rows = ok(await (view === 'owner' ? q.limit(1000) : q.range(page * PAGE, page * PAGE + PAGE))) as unknown as Row[]
  if (view === 'owner') rows = rows.filter(r => !r.requester?.is_active || (r.assignee_id && !r.assignee?.is_active))
  const more = view !== 'owner' && rows.length > PAGE, shown = more ? rows.slice(0, PAGE) : rows, counts = await countsOf(shown.map(r => r.id))
  return NextResponse.json({ requests: shown.map(r => ({ ...r, counts: counts.get(r.id) ?? { total: 0, sent: 0, failed: 0 } })), more })
})

export const POST = (req: NextRequest) => guarded(req, 'request', async who => {
  const b = await req.json().catch(() => null) as Record<string, unknown> | null
  if (!b) return bad('The form could not be read.')
  if (Array.isArray(b.people) && b.people.length > MAX_PEOPLE) return bad(`One request can hold up to ${MAX_PEOPLE.toLocaleString('en-GB')} people. Split the list.`)
  if (Array.isArray(b.companies) && b.companies.some(c => !['at', 'exclude', 'similar'].includes(c?.use) || !Array.isArray(c.rows) || c.rows.length > MAX_PEOPLE)) return bad('Say what each company list is for: find people at them, exclude them, or find similar ones.')
  const r = await createRequest(who.staffId, b)
  return 'error' in r ? bad(r.error) : NextResponse.json(r)
})
