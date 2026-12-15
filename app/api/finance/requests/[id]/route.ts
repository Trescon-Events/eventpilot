/**
 * /api/finance/requests/[id]
 *   GET    the request, its approval trail, comments, documents (if this person may see files) and what they can do next
 *   PATCH  edit — only the requester, only while it is a draft or sent back. A change to amount, currency, vendor or type on a
 *          request that was sent back makes it start again at the internal step when it is resubmitted (PRD 3.1).
 */
import { NextRequest, NextResponse } from 'next/server'
import { supabaseAdmin } from '@/app/lib/supabase'
import { requireFp, can } from '@/app/lib/finance-portal/access'
import { logAudit } from '@/app/lib/finance-portal/audit'
import { decisionOptions, boardOptions } from '@/app/lib/finance-portal/workflow'
import { budgetBoxFor } from '@/app/lib/finance-portal/budgets'
import { loadRequest, canSeeRequest, canSeeDocuments, shapeRequests, parseRequestInput, checkRequestRefs, type RequestRow } from '@/app/lib/finance-portal/requests'

export const runtime = 'nodejs'
type Ctx = { params: Promise<{ id: string }> }

export async function GET(req: NextRequest, { params }: Ctx) {
  const a = await requireFp(req)
  if (!a.ok) return a.res
  const row = await loadRequest((await params).id)
  if (!row || !canSeeRequest(a.ctx, row)) return NextResponse.json({ error: 'Not found' }, { status: 404 })   // same answer for "no such request" and "not yours"
  const [shaped] = await shapeRequests([row])
  const showDocs = canSeeDocuments(a.ctx, row)
  const [steps, comments, docs] = await Promise.all([
    supabaseAdmin.from('fp_approval_steps').select('id, step, action, comment, created_at, actor:actor_id(name), expected:expected_id(name)').eq('request_id', row.id).order('created_at'),
    supabaseAdmin.from('fp_comments').select('id, body, created_at, author:author_id(name)').eq('request_id', row.id).order('created_at'),
    showDocs ? supabaseAdmin.from('fp_documents').select('id, kind, file_name, mime_type, size_bytes, created_at, uploader:uploaded_by(name)').eq('request_id', row.id).is('voided_at', null).order('created_at') : Promise.resolve({ data: [] }),
  ])
  let commitment = null
  if (row.commitment_id) {
    const [c, used] = await Promise.all([
      supabaseAdmin.from('fp_commitments').select('id, description, agreed_total, currency').eq('id', row.commitment_id).maybeSingle(),
      supabaseAdmin.from('fp_requests').select('amount, status').eq('commitment_id', row.commitment_id).not('status', 'in', '(cancelled,rejected)'),
    ])
    if (c.data) commitment = { ...c.data, agreed_total: Number(c.data.agreed_total), requested_so_far: (used.data ?? []).reduce((s, x) => s + Number(x.amount), 0),
      paid_so_far: (used.data ?? []).filter(x => x.status === 'paid').reduce((s, x) => s + Number(x.amount), 0),
      balance_due: Math.max(0, Number(c.data.agreed_total) - (used.data ?? []).filter(x => x.status === 'paid').reduce((s, x) => s + Number(x.amount), 0)) }
  }
  let payment = null
  if (row.status === 'paid') {
    const { data: p } = await supabaseAdmin.from('fp_payments').select('amount_paid, currency, paid_date, bank_reference, rate_to_usd, outside_run, proof_document_id, payer:paid_by(name)').eq('request_id', row.id).maybeSingle()
    if (p) { const pr = p.payer as { name: string } | { name: string }[] | null; payment = { ...p, payer: (Array.isArray(pr) ? pr[0]?.name : pr?.name) ?? '', proof_document_id: showDocs ? p.proof_document_id : null } }
  }
  const canPay = (can.financeAdmin(a.ctx) || can.payer(a.ctx)) && (row.status === 'in_run' || (row.status === 'approved' && row.urgent)) && !row.locked
  const mine = row.requested_by === a.ctx.staffId
  const decision = await decisionOptions(a.ctx, row)
  const board = await boardOptions(a.ctx, row)
  // Budget box (PRD 3.6): for the people who decide (internal approver, finance, Board) and finance viewers. Never for a plain requester.
  const seesBudget = can.seeAll(a.ctx) || can.anyReviewer(a.ctx) || row.internal_approver_id === a.ctx.staffId
  const budget = seesBudget ? await budgetBoxFor({ id: row.id, cost_kind: row.cost_kind, event_id: row.event_id, office_code: row.office_code, expense_type_id: row.expense_type_id, amount: Number(row.amount), currency: row.currency, due_date: row.due_date, status: row.status }).catch(() => null) : null
  return NextResponse.json({
    budget,
    request: shaped, decision, board, payment, can_pay: canPay, outside_run: row.status === 'approved', steps: steps.data ?? [], comments: comments.data ?? [], documents: docs.data ?? [], documents_hidden: !showDocs, commitment,
    actions: {
      edit: mine && (row.status === 'planned' || row.status === 'sent_back'),
      submit: mine && (row.status === 'planned' || row.status === 'sent_back'),
      cancel: (mine || can.financeAdmin(a.ctx)) && !['paid', 'cancelled', 'rejected', 'in_run'].includes(row.status) && !row.locked,
      attach: mine && !['paid', 'cancelled', 'rejected'].includes(row.status),
    },
  })
}

export async function PATCH(req: NextRequest, { params }: Ctx) {
  const a = await requireFp(req)
  if (!a.ok) return a.res
  const row = await loadRequest((await params).id)
  if (!row || row.requested_by !== a.ctx.staffId) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  if (row.status !== 'planned' && row.status !== 'sent_back') return NextResponse.json({ error: 'It can only be edited while it is a draft or sent back' }, { status: 409 })
  const body = await req.json().catch(() => null)
  const parsed = parseRequestInput({ kind: row.kind, ...body })
  if ('error' in parsed) return NextResponse.json({ error: parsed.error }, { status: 400 })
  const v = parsed.value
  const bad = await checkRequestRefs(v, row.id)
  if (bad) return NextResponse.json({ error: bad }, { status: 400 })

  const critical = Number(row.amount) !== v.amount || row.currency !== v.currency || row.vendor_id !== v.vendor_id || row.expense_type_id !== v.expense_type_id
  const patch = {
    cost_kind: v.cost_kind, event_id: v.event_id, office_code: v.office_code, expense_type_id: v.expense_type_id, vendor_id: v.vendor_id,
    description: v.description, amount: v.amount, currency: v.currency, due_date: v.due_date, stage: v.stage, payment_kind: v.payment_kind,
    commitment_id: v.payment_kind === 'full' ? null : v.commitment_id ?? row.commitment_id, urgent: v.urgent, urgent_reason: v.urgent_reason,
    restart_internal: row.status === 'sent_back' ? row.restart_internal || critical : false, updated_at: new Date().toISOString(),
  }
  const { error } = await supabaseAdmin.from('fp_requests').update(patch).eq('id', row.id).eq('status', row.status)
  if (error) return NextResponse.json({ error: 'Could not save' }, { status: 500 })
  const before: Record<string, unknown> = {}, after: Record<string, unknown> = {}
  for (const k of Object.keys(patch) as (keyof typeof patch)[]) if (k !== 'updated_at' && String((row as unknown as Record<string, unknown>)[k]) !== String(patch[k])) { before[k] = (row as unknown as Record<string, unknown>)[k]; after[k] = patch[k] }
  try { await logAudit({ actorId: a.ctx.staffId, action: 'request.edit', recordType: 'request', recordId: row.id, requestId: row.id, oldValues: before, newValues: after }) }
  catch (e) { console.error(e); return NextResponse.json({ error: 'Saved, but the audit log failed — tell Madhu' }, { status: 500 }) }
  return NextResponse.json({ ok: true, restart_internal: patch.restart_internal })
}
