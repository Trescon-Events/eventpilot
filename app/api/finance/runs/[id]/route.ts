/**
 * GET  /api/finance/runs/[id] — one run: the items (waiting and paid), totals by currency, and what is approved but waiting for the next run.
 * POST /api/finance/runs/[id] {action: 'sync' | 'close' | 'carry_forward', request_id?} — finance admins and payers only.
 */
import { NextRequest, NextResponse } from 'next/server'
import { supabaseAdmin } from '@/app/lib/supabase'
import { requireFp, isUuid } from '@/app/lib/finance-portal/access'
import { REQUEST_SELECT, shapeRequests, loadRequest } from '@/app/lib/finance-portal/requests'
import { canViewRuns, canRunActions, loadRun, syncRun, closeRun, carryForward, cutoffFor } from '@/app/lib/finance-portal/runs'

export const runtime = 'nodejs'
type Named = { name: string } | { name: string }[] | null
const nm = (v: Named) => (Array.isArray(v) ? v[0]?.name : v?.name) ?? ''

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const a = await requireFp(req, canViewRuns)
  if (!a.ok) return a.res
  const id = (await params).id
  const run = isUuid(id) ? await loadRun(id) : null
  if (!run) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  const { data: items } = await supabaseAdmin.from('fp_run_items').select('request_id').eq('run_id', run.id)
  const ids = (items ?? []).map(i => i.request_id)
  const { data: rows } = ids.length ? await supabaseAdmin.from('fp_requests').select(REQUEST_SELECT).in('id', ids).in('status', ['in_run', 'paid']) : { data: [] }
  const shaped = await shapeRequests((rows ?? []) as unknown as Parameters<typeof shapeRequests>[0])
  const paidIds = shaped.filter(s => s.status === 'paid').map(s => s.id)
  const [pay, docs, nextUp] = await Promise.all([
    paidIds.length ? supabaseAdmin.from('fp_payments').select('request_id, amount_paid, currency, paid_date, bank_reference, rate_to_usd, outside_run, proof_document_id, payer:paid_by(name)').in('request_id', paidIds) : { data: [] },
    ids.length ? supabaseAdmin.from('fp_documents').select('id, request_id, kind, file_name').in('request_id', ids).is('voided_at', null) : { data: [] },
    run.status === 'open' ? supabaseAdmin.from('fp_requests').select(REQUEST_SELECT).eq('status', 'approved').order('board_approved_at') : { data: [] },
  ])
  const items2 = shaped.map(s => {
    const p = (pay.data ?? []).find(x => x.request_id === s.id)
    return { ...s, documents: (docs.data ?? []).filter(d => d.request_id === s.id), payment: p ? { ...p, payer: nm(p.payer as Named) } : null }
  }).sort((x, y) => (x.currency + (x.finance_office ?? '')).localeCompare(y.currency + (y.finance_office ?? '')) || x.due_date.localeCompare(y.due_date))
  const totals = new Map<string, { currency: string; waiting: number; paid: number; usd: number | null }>()
  for (const s of items2) {
    const t = totals.get(s.currency) ?? { currency: s.currency, waiting: 0, paid: 0, usd: 0 }
    const amt = Number(s.amount)
    if (s.status === 'paid') t.paid += Number(s.payment?.amount_paid ?? amt); else t.waiting += amt
    t.usd = t.usd !== null && s.amount_usd !== null ? t.usd + Number(s.amount_usd) : null
    totals.set(s.currency, t)
  }
  const nextRows = await shapeRequests((nextUp.data ?? []) as unknown as Parameters<typeof shapeRequests>[0])
  const cutoff = cutoffFor(run.run_date)
  return NextResponse.json({
    run, cutoff: cutoff.toISOString(), can_act: canRunActions(a.ctx), items: items2, totals: [...totals.values()],
    next_up: nextRows.filter(r => !ids.includes(r.id)),
  })
}

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const a = await requireFp(req, canRunActions)
  if (!a.ok) return a.res
  const id = (await params).id
  const run = isUuid(id) ? await loadRun(id) : null
  if (!run) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  const body = await req.json().catch(() => null)
  try {
    if (body?.action === 'sync') { const r = await syncRun(a.ctx, run); return r.ok ? NextResponse.json({ ok: true, added: r.added }) : NextResponse.json({ error: r.error }, { status: r.code }) }
    if (body?.action === 'close') { const r = await closeRun(a.ctx, run); return r.ok ? NextResponse.json({ ok: true, carried: r.carried, paid: r.paid }) : NextResponse.json({ error: r.error }, { status: r.code }) }
    if (body?.action === 'carry_forward') {
      if (run.status !== 'open') return NextResponse.json({ error: 'This run is closed' }, { status: 409 })
      const row = isUuid(body.request_id) ? await loadRequest(body.request_id) : null
      if (!row) return NextResponse.json({ error: 'Not found' }, { status: 404 })
      const r = await carryForward(a.ctx, run, row)
      return r.ok ? NextResponse.json({ ok: true }) : NextResponse.json({ error: r.error }, { status: r.code })
    }
  } catch (e) { console.error(e); return NextResponse.json({ error: 'Something went wrong' }, { status: 500 }) }
  return NextResponse.json({ error: 'action must be sync, close or carry_forward' }, { status: 400 })
}
