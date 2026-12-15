/**
 * GET  /api/finance/board?tab=waiting|decided — the Board queue: waiting (incl. on hold) or recently decided, with files and the trail so far.
 * POST /api/finance/board {ids:[...], action, comment} — item-by-item or tick-several decisions; each id succeeds or fails on its own.
 * Board members and Madhu only.
 */
import { NextRequest, NextResponse } from 'next/server'
import { supabaseAdmin } from '@/app/lib/supabase'
import { requireFp, can } from '@/app/lib/finance-portal/access'
import { budgetBoxFor } from '@/app/lib/finance-portal/budgets'
import { REQUEST_SELECT, shapeRequests, loadRequest } from '@/app/lib/finance-portal/requests'
import { boardOptions, decideBoard } from '@/app/lib/finance-portal/workflow'

export const runtime = 'nodejs'
type Named = { name: string } | { name: string }[] | null
const nm = (v: Named) => (Array.isArray(v) ? v[0]?.name : v?.name) ?? ''

export async function GET(req: NextRequest) {
  const a = await requireFp(req, can.boardAct)
  if (!a.ok) return a.res
  const decided = req.nextUrl.searchParams.get('tab') === 'decided'
  const q = supabaseAdmin.from('fp_requests').select(REQUEST_SELECT)
  const { data, error } = decided
    ? await q.in('status', ['approved', 'in_run', 'paid', 'rejected', 'on_hold']).order('updated_at', { ascending: false }).limit(100)
    : await q.in('status', ['awaiting_board', 'on_hold']).order('urgent', { ascending: false }).order('waiting_since', { ascending: true, nullsFirst: true }).limit(200)
  if (error) return NextResponse.json({ error: 'Could not load' }, { status: 500 })
  const rows = (data ?? []) as unknown as Parameters<typeof shapeRequests>[0]
  const shaped = await shapeRequests(rows)
  const ids = shaped.map(s => s.id)
  const [steps, docs] = ids.length ? await Promise.all([
    supabaseAdmin.from('fp_approval_steps').select('request_id, step, action, comment, created_at, actor:actor_id(name)').in('request_id', ids).order('created_at'),
    supabaseAdmin.from('fp_documents').select('id, request_id, kind, file_name').in('request_id', ids).is('voided_at', null),
  ]) : [{ data: [] }, { data: [] }]
  const out = []
  for (const s of shaped) {
    const raw = rows.find(r => r.id === s.id)!
    const trail = (steps.data ?? []).filter(x => x.request_id === s.id).map(x => ({ step: x.step, action: x.action, comment: x.comment, at: x.created_at, by: nm(x.actor as Named) }))
    const opt = await boardOptions(a.ctx, raw)
    const budget = decided ? null : await budgetBoxFor({ id: raw.id, cost_kind: raw.cost_kind, event_id: raw.event_id, office_code: raw.office_code, expense_type_id: raw.expense_type_id, amount: Number(raw.amount), currency: raw.currency, due_date: raw.due_date, status: raw.status }).catch(() => null)
    out.push({ ...s, trail, documents: (docs.data ?? []).filter(d => d.request_id === s.id), board: opt, budget })
  }
  return NextResponse.json(out)
}

export async function POST(req: NextRequest) {
  const a = await requireFp(req, can.boardAct)
  if (!a.ok) return a.res
  const body = await req.json().catch(() => null)
  const ids: unknown = body?.ids, action = body?.action
  if (!Array.isArray(ids) || !ids.length || ids.length > 50 || !ids.every(i => typeof i === 'string')) return NextResponse.json({ error: 'Send between 1 and 50 request ids' }, { status: 400 })
  if (!['approve', 'hold', 'reject', 'ask_info'].includes(action)) return NextResponse.json({ error: 'action must be approve, hold, reject or ask_info' }, { status: 400 })
  const results: { id: string; ok: boolean; error?: string }[] = []
  for (const id of ids as string[]) {
    try {
      const row = await loadRequest(id)
      if (!row) { results.push({ id, ok: false, error: 'Not found' }); continue }
      const r = await decideBoard(a.ctx, row, action, typeof body?.comment === 'string' ? body.comment : '')
      results.push(r.ok ? { id, ok: true } : { id, ok: false, error: r.error })
    } catch (e) { console.error(e); results.push({ id, ok: false, error: 'Something went wrong' }) }
  }
  return NextResponse.json({ results })
}
