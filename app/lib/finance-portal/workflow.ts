/*
  Moving a request along. Step 4 covers SUBMIT and CANCEL; approvals, the Board and payment runs are added in later steps
  to this same file. Every function writes the new state, an approval-step row where the chain moved, and an audit row.
  PRD 3.1.
*/
import { supabaseAdmin } from '@/app/lib/supabase'
import { resolveApprover } from './rules'
import { logAudit } from './audit'
import type { FpContext } from './access'
import type { RequestRow } from './requests'

export type Step = 'internal' | 'finance' | 'board'
type Result = { ok: true; status: string; waitingOn: string | null } | { ok: false; error: string; code: number }
const fail = (error: string, code = 400): Result => ({ ok: false, error, code })

async function addStep(requestId: string, step: Step, action: string, actorId: string | null, expectedId: string | null, comment: string | null) {
  const { error } = await supabaseAdmin.from('fp_approval_steps').insert({ request_id: requestId, step, action, actor_id: actorId, expected_id: expectedId, comment })
  if (error) throw new Error(`Could not record the step: ${error.message}`)
}

/** Which step sent this request back last? Used when the requester resubmits. */
async function lastSendBackStep(requestId: string): Promise<Step | null> {
  const { data } = await supabaseAdmin.from('fp_approval_steps').select('step, action').eq('request_id', requestId)
    .in('action', ['send_back', 'ask_info']).order('created_at', { ascending: false }).limit(1)
  return (data?.[0]?.step as Step | undefined) ?? null
}

/** Draft or sent-back request -> into the chain. Only the requester may submit. */
export async function submitRequest(ctx: FpContext, r: RequestRow): Promise<Result> {
  if (r.requested_by !== ctx.staffId) return fail('Only the person who raised it can send it', 403)
  if (r.status !== 'planned' && r.status !== 'sent_back') return fail('This request has already been sent')

  // Documents the PRD requires before it can leave the requester's hands (3.1, 3.4).
  const { data: docs } = await supabaseAdmin.from('fp_documents').select('kind').eq('request_id', r.id).is('voided_at', null)
  const kinds = new Set((docs ?? []).map(d => d.kind))
  if (r.kind === 'reimbursement' && !kinds.has('receipt')) return fail('Attach the receipt before sending a reimbursement')
  if (r.kind === 'vendor_payment' && r.stage === 'invoice_received' && !(kinds.has('invoice') || kinds.has('quote') || kinds.has('po')))
    return fail('Attach the invoice, quote or PO — you marked the invoice as received')

  const fromStep = r.status === 'sent_back' && !r.restart_internal ? await lastSendBackStep(r.id) : null

  let status: string, waitingOn: string | null = null, internalApprover = r.internal_approver_id
  if (fromStep === 'finance' || fromStep === 'board') {
    status = fromStep === 'finance' ? 'awaiting_finance' : 'awaiting_board'
  } else if (fromStep === 'internal' && r.internal_approver_id) {
    status = 'awaiting_internal'; waitingOn = r.internal_approver_id
  } else {
    // First time through, or edited after the internal step: work out the internal approver again from the rules.
    const { data: t } = await supabaseAdmin.from('fp_expense_types').select('group_code').eq('id', r.expense_type_id).maybeSingle()
    const hit = t ? await resolveApprover({ typeId: r.expense_type_id, groupCode: t.group_code, costKind: r.cost_kind as 'event' | 'office' | 'corporate', eventId: r.event_id, officeCode: r.office_code }) : null
    if (!hit) {
      internalApprover = null; status = 'awaiting_finance'
      await addStep(r.id, 'internal', 'skipped', null, null, 'No approval rule matches this expense, so it goes straight to the finance check')
    } else if (hit.approverId === ctx.staffId) {
      internalApprover = hit.approverId; status = 'awaiting_finance'
      await addStep(r.id, 'internal', 'approve', ctx.staffId, hit.approverId, 'Raised by the approver, so this step is done')
    } else {
      internalApprover = hit.approverId; status = 'awaiting_internal'; waitingOn = hit.approverId
    }
  }

  const now = new Date().toISOString()
  const patch = { status, waiting_on_id: waitingOn, waiting_since: now, internal_approver_id: internalApprover, restart_internal: false, updated_at: now }
  const { error } = await supabaseAdmin.from('fp_requests').update(patch).eq('id', r.id).eq('status', r.status)   // the status check stops a double-click sending it twice
  if (error) return fail('Could not send the request', 500)
  await logAudit({ actorId: ctx.staffId, action: 'request.submit', recordType: 'request', recordId: r.id, requestId: r.id,
    oldValues: { status: r.status }, newValues: { status, waiting_on_id: waitingOn } })
  return { ok: true, status, waitingOn }
}

/** Cancel with a reason. The requester can cancel their own request until it is paid; a finance admin can cancel any unpaid one. */
export async function cancelRequest(ctx: FpContext, r: RequestRow, reason: string, isFinanceAdmin: boolean): Promise<Result> {
  if (r.requested_by !== ctx.staffId && !isFinanceAdmin) return fail('Only the requester or a finance admin can cancel', 403)
  if (['paid', 'cancelled', 'rejected'].includes(r.status) || r.locked) return fail(`A ${r.status} request cannot be cancelled`)
  if (r.status === 'in_run') return fail('It is in a payment run. Ask finance to take it out of the run first')
  const why = reason.trim().slice(0, 300)
  if (why.length < 3) return fail('Give a reason for cancelling')
  const now = new Date().toISOString()
  const { error } = await supabaseAdmin.from('fp_requests').update({ status: 'cancelled', cancelled_reason: why, waiting_on_id: null, waiting_since: null, updated_at: now }).eq('id', r.id).eq('status', r.status)
  if (error) return fail('Could not cancel', 500)
  await logAudit({ actorId: ctx.staffId, action: 'request.cancel', recordType: 'request', recordId: r.id, requestId: r.id, oldValues: { status: r.status }, newValues: { status: 'cancelled' }, note: why })
  return { ok: true, status: 'cancelled', waitingOn: null }
}
