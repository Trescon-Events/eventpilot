/*
  Moving a request along the chain (PRD 3.1): raise -> internal approval -> finance check -> Board -> payment run.
  This file covers submit, cancel, the internal and finance decisions, and the 2-working-day auto-move.
  The Board decision and payment runs are added in the next steps.

  Every function: (1) moves the request with a check that its status is still what we read (so a double click or two
  people acting at once cannot both succeed), (2) records the step, (3) writes the audit log.
*/
import { supabaseAdmin } from '@/app/lib/supabase'
import { resolveApprover } from './rules'
import { logAudit } from './audit'
import { can, type FpContext } from './access'
import { financePool, notifyEvent } from './notifications'
import type { RequestRow } from './requests'

export type Step = 'internal' | 'finance' | 'board'
export type DecisionAction = 'approve' | 'send_back' | 'reject'
type Result = { ok: true; status: string; waitingOn: string | null } | { ok: false; error: string; code: number }
const fail = (error: string, code = 400): Result => ({ ok: false, error, code })

async function addStep(requestId: string, step: Step, action: string, actorId: string | null, expectedId: string | null, comment: string | null) {
  const { error } = await supabaseAdmin.from('fp_approval_steps').insert({ request_id: requestId, step, action, actor_id: actorId, expected_id: expectedId, comment })
  if (error) throw new Error(`Could not record the step: ${error.message}`)
}

/** Move only if the request is still in the status we read. Returns false when someone else got there first. */
export async function move(r: RequestRow, patch: Record<string, unknown>): Promise<boolean> {
  const { data, error } = await supabaseAdmin.from('fp_requests').update({ ...patch, updated_at: new Date().toISOString() }).eq('id', r.id).eq('status', r.status).select('id')
  if (error) throw new Error(`Could not move the request: ${error.message}`)
  return (data?.length ?? 0) === 1
}

/** Which step sent this request back last? Used when the requester resubmits. */
async function lastSendBackStep(requestId: string): Promise<Step | null> {
  const { data } = await supabaseAdmin.from('fp_approval_steps').select('step, action').eq('request_id', requestId)
    .in('action', ['send_back', 'ask_info']).order('created_at', { ascending: false }).limit(1)
  return (data?.[0]?.step as Step | undefined) ?? null
}

/** Has the file the Board needs been attached? (An invoice for a vendor payment; reimbursements already require a receipt to be sent.) */
export async function hasBoardDocument(r: Pick<RequestRow, 'id' | 'kind'>): Promise<boolean> {
  const { data } = await supabaseAdmin.from('fp_documents').select('kind').eq('request_id', r.id).is('voided_at', null)
  if (r.kind === 'subscription_renewal' || r.kind === 'top_up') return true       // card charges: the invoice only exists after the charge
  const kinds = new Set((data ?? []).map(d => d.kind))
  return r.kind === 'reimbursement' ? kinds.has('receipt') : kinds.has('invoice')
}

/** Who approved the internal step (so they do not also act at the finance check — the same-person rule, PRD 3.1). */
async function internalApprover(requestId: string): Promise<string | null> {
  const { data } = await supabaseAdmin.from('fp_approval_steps').select('actor_id').eq('request_id', requestId).eq('step', 'internal').eq('action', 'approve').order('created_at', { ascending: false }).limit(1)
  return data?.[0]?.actor_id ?? null
}

/* ── Submit ─────────────────────────────────────────────────────────────────────────────────── */
/** Draft or sent-back request -> into the chain. Only the requester may submit. */
export async function submitRequest(ctx: FpContext, r: RequestRow): Promise<Result> {
  if (r.requested_by !== ctx.staffId) return fail('Only the person who raised it can send it', 403)
  if (r.status !== 'planned' && r.status !== 'sent_back') return fail('This request has already been sent')

  const { data: docs } = await supabaseAdmin.from('fp_documents').select('kind').eq('request_id', r.id).is('voided_at', null)
  const kinds = new Set((docs ?? []).map(d => d.kind))
  if (r.kind === 'reimbursement' && !kinds.has('receipt')) return fail('Attach the receipt before sending a reimbursement')
  if (r.kind === 'vendor_payment' && r.stage === 'invoice_received' && !(kinds.has('invoice') || kinds.has('quote') || kinds.has('po')))
    return fail('Attach the invoice, quote or PO — you marked the invoice as received')

  const fromStep = r.status === 'sent_back' && !r.restart_internal ? await lastSendBackStep(r.id) : null
  let status: string, waitingOn: string | null = null, internalApproverId = r.internal_approver_id
  let stepRow: { step: Step; action: string; actor: string | null; expected: string | null; comment: string } | null = null

  if (fromStep === 'finance' || fromStep === 'board') status = fromStep === 'finance' ? 'awaiting_finance' : 'awaiting_board'
  else if (fromStep === 'internal' && r.internal_approver_id) { status = 'awaiting_internal'; waitingOn = r.internal_approver_id }
  else {
    const { data: t } = await supabaseAdmin.from('fp_expense_types').select('group_code').eq('id', r.expense_type_id).maybeSingle()
    const hit = t ? await resolveApprover({ typeId: r.expense_type_id, groupCode: t.group_code, costKind: r.cost_kind as 'event' | 'office' | 'corporate', eventId: r.event_id, officeCode: r.office_code }) : null
    if (!hit) {
      internalApproverId = null; status = 'awaiting_finance'
      stepRow = { step: 'internal', action: 'skipped', actor: null, expected: null, comment: 'No approval rule matches this expense, so it goes straight to the finance check' }
    } else if (hit.approverId === ctx.staffId) {
      internalApproverId = hit.approverId; status = 'awaiting_finance'
      stepRow = { step: 'internal', action: 'approve', actor: ctx.staffId, expected: hit.approverId, comment: 'Raised by the approver, so this step is done' }
    } else { internalApproverId = hit.approverId; status = 'awaiting_internal'; waitingOn = hit.approverId }
  }

  const now = new Date().toISOString()
  if (!(await move(r, { status, waiting_on_id: waitingOn, waiting_since: now, internal_approver_id: internalApproverId, restart_internal: false }))) return fail('Someone else just changed this request. Reload it.', 409)
  if (stepRow) await addStep(r.id, stepRow.step, stepRow.action, stepRow.actor, stepRow.expected, stepRow.comment)
  await logAudit({ actorId: ctx.staffId, action: 'request.submit', recordType: 'request', recordId: r.id, requestId: r.id, oldValues: { status: r.status }, newValues: { status, waiting_on_id: waitingOn } })
  await notifyEvent(status === 'awaiting_internal' ? 'to_internal' : status === 'awaiting_finance' ? 'to_finance' : 'to_board', { ...r, internal_approver_id: internalApproverId, status }, ctx.staffId)
  return { ok: true, status, waitingOn }
}

/* ── Cancel ─────────────────────────────────────────────────────────────────────────────────── */
export async function cancelRequest(ctx: FpContext, r: RequestRow, reason: string, isFinanceAdmin: boolean): Promise<Result> {
  if (r.requested_by !== ctx.staffId && !isFinanceAdmin) return fail('Only the requester or a finance admin can cancel', 403)
  if (['paid', 'cancelled', 'rejected'].includes(r.status) || r.locked) return fail(`A ${r.status} request cannot be cancelled`)
  if (r.status === 'in_run') return fail('It is in a payment run. Ask finance to take it out of the run first')
  const why = reason.trim().slice(0, 300)
  if (why.length < 3) return fail('Give a reason for cancelling')
  if (!(await move(r, { status: 'cancelled', cancelled_reason: why, waiting_on_id: null, waiting_since: null }))) return fail('Someone else just changed this request. Reload it.', 409)
  await logAudit({ actorId: ctx.staffId, action: 'request.cancel', recordType: 'request', recordId: r.id, requestId: r.id, oldValues: { status: r.status }, newValues: { status: 'cancelled' }, note: why })
  return { ok: true, status: 'cancelled', waitingOn: null }
}

/* ── Internal and finance decisions ─────────────────────────────────────────────────────────── */
export interface DecisionOptions { step: 'internal' | 'finance'; can: boolean; why?: string; needsInvoice?: boolean }

/** What may THIS person do on THIS request right now? (Used by the screens and re-checked by the server on every decision.) */
export async function decisionOptions(ctx: FpContext, r: RequestRow): Promise<DecisionOptions | null> {
  if (r.status === 'awaiting_internal') {
    if (r.requested_by === ctx.staffId) return { step: 'internal', can: false, why: 'You cannot approve your own request' }
    const ok = ctx.isOwner || r.internal_approver_id === ctx.staffId
    return ok ? { step: 'internal', can: true } : null
  }
  if (r.status === 'awaiting_finance') {
    if (!can.reviewOffice(ctx, r.finance_office)) return null
    if (r.requested_by === ctx.staffId) return { step: 'finance', can: false, why: 'You cannot approve your own request' }
    if ((await internalApprover(r.id)) === ctx.staffId) return { step: 'finance', can: false, why: 'You already approved this at the internal step, so another reviewer will check it' }
    return { step: 'finance', can: true, needsInvoice: !(await hasBoardDocument(r)) }
  }
  return null
}

/** Approve, send back (with a question) or reject, at the internal step or the finance check. */
export async function decide(ctx: FpContext, r: RequestRow, action: DecisionAction, comment: string): Promise<Result> {
  const opt = await decisionOptions(ctx, r)
  if (!opt) return fail('Not found', 404)
  if (!opt.can) return fail(opt.why ?? 'You cannot decide this one', 403)
  const text = comment.trim().slice(0, 1000)
  if (action !== 'approve' && text.length < 3) return fail(action === 'send_back' ? 'Say what the requester needs to fix or answer' : 'Give a reason for rejecting')
  const step = opt.step, now = new Date().toISOString()
  const expected = step === 'internal' ? r.internal_approver_id : null

  let patch: Record<string, unknown>, extraSkip: { step: Step; note: string } | null = null
  if (action === 'send_back') patch = { status: 'sent_back', waiting_on_id: r.requested_by, waiting_since: now }
  else if (action === 'reject') patch = { status: 'rejected', waiting_on_id: null, waiting_since: null }
  else if (step === 'internal') {
    // Same-person rule: if nobody except the approver could do the finance check, that step is skipped — but only if the file the Board needs is there.
    const pool = (await financePool(r.finance_office)).filter(id => id !== ctx.staffId && id !== r.requested_by)
    if (pool.length === 0 && (await hasBoardDocument(r))) { patch = { status: 'awaiting_board', waiting_on_id: null, waiting_since: now }; extraSkip = { step: 'finance', note: 'No one else is available for the finance check, so it was skipped' } }
    else patch = { status: 'awaiting_finance', waiting_on_id: null, waiting_since: now }
  } else {
    if (opt.needsInvoice) return fail('The invoice is not attached yet. Ask the requester to attach it, then approve (a heads-up cannot go to the Board without an invoice).', 409)
    patch = { status: 'awaiting_board', waiting_on_id: null, waiting_since: now }
  }
  if (!(await move(r, patch))) return fail('Someone else just decided this request. Reload it.', 409)
  await addStep(r.id, step, action, ctx.staffId, expected, text || null)
  if (extraSkip) await addStep(r.id, extraSkip.step, 'skipped', null, null, extraSkip.note)
  await logAudit({ actorId: ctx.staffId, action: `request.${step}.${action}`, recordType: 'request', recordId: r.id, requestId: r.id, oldValues: { status: r.status }, newValues: { status: patch.status }, note: text || null })
  await notifyEvent(action === 'send_back' ? 'sent_back' : action === 'reject' ? 'rejected' : patch.status === 'awaiting_board' ? 'to_board' : 'to_finance', { ...r, status: String(patch.status) }, ctx.staffId, text)
  return { ok: true, status: String(patch.status), waitingOn: (patch.waiting_on_id as string | null) ?? null }
}

/* ── The 2-working-day auto-move ────────────────────────────────────────────────────────────── */
/** Whole working days (Mon–Fri) between two moments, counting the days that have fully passed. */
export function workingDaysBetween(from: Date, to: Date): number {
  let n = 0; const d = new Date(Date.UTC(from.getUTCFullYear(), from.getUTCMonth(), from.getUTCDate()))
  const end = Date.UTC(to.getUTCFullYear(), to.getUTCMonth(), to.getUTCDate())
  while (d.getTime() < end) { d.setUTCDate(d.getUTCDate() + 1); const w = d.getUTCDay(); if (w !== 0 && w !== 6) n++ }
  return n
}

/** An internal approver who has not acted within 2 working days: the request moves on to the finance reviewer, and the log says why. */
export async function sweepAutoMove(now = new Date(), afterDays = 2): Promise<{ moved: string[] }> {
  const { data } = await supabaseAdmin.from('fp_requests').select('*').eq('status', 'awaiting_internal').not('waiting_since', 'is', null)
  const moved: string[] = []
  for (const r of (data ?? []) as RequestRow[]) {
    if (workingDaysBetween(new Date(r.waiting_since!), now) < afterDays) continue
    if (!(await move(r, { status: 'awaiting_finance', waiting_on_id: null, waiting_since: now.toISOString() }))) continue
    await addStep(r.id, 'internal', 'auto_moved', null, r.internal_approver_id, `The internal approver did not act within ${afterDays} working days, so the request moved to the finance check`)
    await logAudit({ actorId: null, action: 'request.internal.auto_moved', recordType: 'request', recordId: r.id, requestId: r.id, oldValues: { status: 'awaiting_internal' }, newValues: { status: 'awaiting_finance' }, note: `No action in ${afterDays} working days` })
    await notifyEvent('auto_moved', r, null)
    moved.push(r.id)
  }
  return { moved }
}

/* ── Board decisions (PRD 3.2) ──────────────────────────────────────────────────────────────── */
export type BoardAction = 'approve' | 'hold' | 'reject' | 'ask_info'
export interface BoardOptions { approve: boolean; hold: boolean; reject: boolean; ask_info: boolean; why?: string; needsInvoice?: boolean }
const BOARD_OPEN = ['awaiting_board', 'approved', 'in_run', 'on_hold']

/** What may THIS person do at the Board on THIS request right now? null = not a Board matter for them. */
export async function boardOptions(ctx: FpContext, r: RequestRow): Promise<BoardOptions | null> {
  if (!can.boardAct(ctx) || !BOARD_OPEN.includes(r.status) || r.locked) return null
  const none = { approve: false, hold: false, reject: false, ask_info: false }
  if (r.requested_by === ctx.staffId) return { ...none, why: 'This is your own request, so another Board member has to decide it' }
  const needsInvoice = !(await hasBoardDocument(r))
  return {
    // One approval is enough: once approved, other Board members have no Approve button. A hold can be released by approving.
    approve: r.status !== 'approved' && r.status !== 'in_run' && !needsInvoice,
    hold: r.status !== 'on_hold', reject: true, ask_info: true,
    needsInvoice: needsInvoice && r.status !== 'approved' && r.status !== 'in_run',
    why: needsInvoice && r.status !== 'approved' && r.status !== 'in_run' ? 'The invoice is not attached yet, so it cannot be approved. Ask the requester for it.' : undefined,
  }
}

export async function decideBoard(ctx: FpContext, r: RequestRow, action: BoardAction, comment: string): Promise<Result> {
  const opt = await boardOptions(ctx, r)
  if (!opt) return fail('Not found', 404)
  if (!opt[action]) return fail(opt.why ?? (action === 'approve' && (r.status === 'approved' || r.status === 'in_run') ? 'Already approved' : 'You cannot do that on this request'), (r.status === 'approved' || r.status === 'in_run') && action === 'approve' ? 409 : 403)
  const text = comment.trim().slice(0, 1000)
  if (action !== 'approve' && text.length < 3) return fail(action === 'hold' ? 'Say why it is on hold' : action === 'reject' ? 'Give a reason for rejecting' : 'Say what you need to know')
  const now = new Date().toISOString()
  // A hold, reject or question after an approval overrides it, so the approval fields are cleared (the trail still shows who approved).
  const patch: Record<string, unknown> =
    action === 'approve' ? { status: 'approved', board_approved_by: ctx.staffId, board_approved_at: now, waiting_on_id: null, waiting_since: null }
    : action === 'hold' ? { status: 'on_hold', board_approved_by: null, board_approved_at: null, waiting_on_id: null, waiting_since: now }
    : action === 'reject' ? { status: 'rejected', board_approved_by: null, board_approved_at: null, waiting_on_id: null, waiting_since: null }
    : { status: 'sent_back', board_approved_by: null, board_approved_at: null, waiting_on_id: r.requested_by, waiting_since: now }
  if (!(await move(r, patch))) return fail('Someone else just decided this request. Reload it.', 409)
  await addStep(r.id, 'board', action, ctx.staffId, null, text || null)
  await logAudit({ actorId: ctx.staffId, action: `request.board.${action}`, recordType: 'request', recordId: r.id, requestId: r.id, oldValues: { status: r.status, board_approved_by: r.board_approved_by }, newValues: { status: patch.status }, note: text || null })
  await notifyEvent(action === 'approve' ? 'board_approved' : action === 'hold' ? 'board_hold' : action === 'reject' ? 'board_reject' : 'ask_info', { ...r, status: String(patch.status) }, ctx.staffId, text)
  return { ok: true, status: String(patch.status), waitingOn: (patch.waiting_on_id as string | null) ?? null }
}
