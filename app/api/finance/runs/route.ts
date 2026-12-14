/**
 * GET  /api/finance/runs — past and current payment runs (finance admins, payers, finance viewers, Board, Madhu).
 * POST /api/finance/runs — open this week's run (or the next one if this week's is closed) and add everything the Board approved by the
 *                          Tuesday 6 pm cut-off. Finance admins and payers only. Safe to call again: it only adds what is new.
 */
import { NextRequest, NextResponse } from 'next/server'
import { supabaseAdmin } from '@/app/lib/supabase'
import { requireFp } from '@/app/lib/finance-portal/access'
import { canViewRuns, canRunActions, ensureCurrentRun, syncRun, cutoffFor, dubaiToday, wednesdayOnOrAfter } from '@/app/lib/finance-portal/runs'

export const runtime = 'nodejs'

export async function GET(req: NextRequest) {
  const a = await requireFp(req, canViewRuns)
  if (!a.ok) return a.res
  const { data: runs } = await supabaseAdmin.from('fp_payment_runs').select('id, run_date, status, closed_at').order('run_date', { ascending: false }).limit(30)
  const ids = (runs ?? []).map(r => r.id)
  const { data: items } = ids.length ? await supabaseAdmin.from('fp_run_items').select('run_id, request_id').in('run_id', ids) : { data: [] }
  const reqIds = [...new Set((items ?? []).map(i => i.request_id))]
  const { data: reqs } = reqIds.length ? await supabaseAdmin.from('fp_requests').select('id, status').in('id', reqIds) : { data: [] }
  const status = new Map((reqs ?? []).map(r => [r.id, r.status]))
  const out = (runs ?? []).map(r => {
    const its = (items ?? []).filter(i => i.run_id === r.id)
    return { ...r, waiting: its.filter(i => status.get(i.request_id) === 'in_run').length, paid: its.filter(i => status.get(i.request_id) === 'paid').length }
  })
  const next = wednesdayOnOrAfter(dubaiToday())
  return NextResponse.json({ runs: out, next_run_date: next, next_cutoff: cutoffFor(next).toISOString(), can_act: canRunActions(a.ctx) })
}

export async function POST(req: NextRequest) {
  const a = await requireFp(req, canRunActions)
  if (!a.ok) return a.res
  try {
    const run = await ensureCurrentRun(a.ctx)
    const s = await syncRun(a.ctx, run)
    if (!s.ok) return NextResponse.json({ error: s.error }, { status: s.code })
    return NextResponse.json({ ok: true, id: run.id, added: s.added })
  } catch (e) { console.error(e); return NextResponse.json({ error: 'Could not open the run' }, { status: 500 }) }
}
