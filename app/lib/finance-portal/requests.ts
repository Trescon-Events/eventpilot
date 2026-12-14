/*
  Payment requests: who may see one, how one is checked before saving, and how it is shaped for the screens.
  PRD sections 2.2 (permissions), 3.1 (flow), 3.4 (reimbursements).

  Status words in the database:
    planned            a DRAFT the requester has saved but not sent yet (only they can see it)
    awaiting_internal  waiting for the internal approver from the rules
    awaiting_finance   waiting for the finance reviewer of the request's office
    awaiting_board     waiting for the Board
    approved           Board-approved, waiting for the next Wednesday run
    in_run             in a payment run
    paid               paid and locked
    sent_back          returned to the requester with a question
    on_hold, rejected, cancelled
  (The request's `stage` — "planned" heads-up or "invoice received" — is a separate field: a heads-up still goes through approval.)
*/
import { supabaseAdmin } from '@/app/lib/supabase'
import { can, isUuid, type FpContext } from './access'
import { getRateToUsd } from './fx'

export const STATUS_LABEL: Record<string, string> = {
  planned: 'Draft', awaiting_internal: 'Waiting for internal approval', awaiting_finance: 'Waiting for finance check',
  awaiting_board: 'Waiting for the Board', approved: 'Approved', in_run: 'In payment run', paid: 'Paid',
  sent_back: 'Sent back to you', on_hold: 'On hold', rejected: 'Rejected', cancelled: 'Cancelled',
}
export const OPEN_STATUSES = ['awaiting_internal', 'awaiting_finance', 'awaiting_board', 'approved', 'in_run', 'sent_back', 'on_hold']
export const REQUEST_KINDS = ['vendor_payment', 'reimbursement', 'top_up', 'subscription_renewal'] as const   // a renewal is raised only by the system (subscriptions.ts)
export const COST_KINDS = ['event', 'office', 'corporate'] as const
export const PAYMENT_KINDS = ['full', 'advance', 'part', 'balance'] as const
export const STAGES = ['planned', 'invoice_received'] as const
export const DOC_KINDS = ['invoice', 'quote', 'po', 'receipt', 'proof_of_payment', 'other'] as const

export interface RequestRow {
  id: string; number: number; kind: string; requested_by: string; cost_kind: string; event_id: string | null; office_code: string | null
  expense_type_id: string; vendor_id: string | null; payee_staff_id: string | null; subscription_id: string | null; commitment_id: string | null
  description: string; amount: number | string; currency: string; due_date: string; stage: string; payment_kind: string
  urgent: boolean; urgent_reason: string | null; status: string; internal_approver_id: string | null; waiting_on_id: string | null
  waiting_since: string | null; board_approved_by: string | null; board_approved_at: string | null; cancelled_reason: string | null
  locked: boolean; finance_office: string | null; restart_internal: boolean; created_at: string; updated_at: string
}

export const refNo = (n: number) => `FP-${String(n).padStart(6, '0')}`

/** Can this person see this request at all? (Drafts are private to the requester.) */
export function canSeeRequest(c: FpContext, r: Pick<RequestRow, 'requested_by' | 'internal_approver_id' | 'status' | 'finance_office'>): boolean {
  if (r.requested_by === c.staffId) return true
  if (r.status === 'planned') return false
  if (can.seeAll(c)) return true
  if (r.internal_approver_id === c.staffId) return true
  if (c.roles.has('finance_reviewer') && (c.reviewerOffices === 'all' || !r.finance_office || c.reviewerOffices.has(r.finance_office))) return true
  if (c.roles.has('payer') && ['approved', 'in_run', 'paid'].includes(r.status)) return true
  return false
}

/** Invoices and receipts are stricter than the request itself: finance viewers see the request but not the files (PRD 2.2). */
export function canSeeDocuments(c: FpContext, r: Pick<RequestRow, 'requested_by' | 'internal_approver_id' | 'status' | 'finance_office'>): boolean {
  if (r.requested_by === c.staffId) return true
  if (r.status === 'planned') return false
  if (c.isOwner || c.roles.has('finance_admin') || c.roles.has('board_approver')) return true
  if (r.internal_approver_id === c.staffId) return true
  if (c.roles.has('finance_reviewer') && (c.reviewerOffices === 'all' || !r.finance_office || c.reviewerOffices.has(r.finance_office))) return true
  if (c.roles.has('payer') && ['approved', 'in_run', 'paid'].includes(r.status)) return true
  return false
}

/** PostgREST filter for "the requests this person may list" (the same rule as canSeeRequest, applied in the query). */
export function visibilityFilter(c: FpContext): string | null {
  const me = c.staffId
  if (can.seeAll(c)) return `requested_by.eq.${me},status.neq.planned`
  const parts = [`requested_by.eq.${me}`, `and(internal_approver_id.eq.${me},status.neq.planned)`]
  if (c.roles.has('finance_reviewer')) {
    if (c.reviewerOffices === 'all') parts.push('status.neq.planned')
    else { const o = [...c.reviewerOffices]; parts.push(o.length ? `and(status.neq.planned,or(finance_office.in.(${o.join(',')}),finance_office.is.null))` : 'and(status.neq.planned,finance_office.is.null)') }
  }
  if (c.roles.has('payer')) parts.push('status.in.(approved,in_run,paid)')
  return parts.join(',')
}

export const REQUEST_SELECT = `
  id, number, kind, requested_by, cost_kind, event_id, office_code, expense_type_id, vendor_id, payee_staff_id, subscription_id, commitment_id,
  description, amount, currency, due_date, stage, payment_kind, urgent, urgent_reason, status, internal_approver_id, waiting_on_id,
  waiting_since, board_approved_by, board_approved_at, cancelled_reason, locked, finance_office, restart_internal, created_at, updated_at,
  requester:requested_by(name), waiting:waiting_on_id(name), vendor:vendor_id(name), event:event_id(name), subscription:subscription_id(tool_name),
  type:expense_type_id(name, group_code, group:group_code(name)), payee:payee_staff_id(name)`

type Named = { name: string } | { name: string }[] | null
const nm = (v: Named | undefined) => (Array.isArray(v) ? v[0]?.name : v?.name) ?? null

/** Add the display fields (names, USD amount) the screens need. */
export async function shapeRequests(rows: (RequestRow & Record<string, unknown>)[]) {
  const cache = new Map<string, Awaited<ReturnType<typeof getRateToUsd>>>()
  const out = []
  for (const r of rows) {
    const key = `${r.currency}|${String(r.due_date).slice(0, 7)}`
    if (!cache.has(key)) cache.set(key, await getRateToUsd(r.currency, r.due_date))
    const fx = cache.get(key) ?? null
    const t = r.type as { name: string; group_code: string; group: Named } | { name: string; group_code: string; group: Named }[] | null
    const type = Array.isArray(t) ? t[0] : t
    out.push({
      id: r.id, number: r.number, ref: refNo(r.number), kind: r.kind, status: r.status, status_label: STATUS_LABEL[r.status] ?? r.status,
      stage: r.stage, payment_kind: r.payment_kind, urgent: r.urgent, urgent_reason: r.urgent_reason,
      description: r.description, amount: Number(r.amount), currency: r.currency, due_date: r.due_date,
      amount_usd: fx ? Math.round(Number(r.amount) * fx.rate * 100) / 100 : null, rate_exact: fx?.exact ?? null,
      cost_kind: r.cost_kind, event_id: r.event_id, event_name: nm(r.event as Named), office_code: r.office_code, finance_office: r.finance_office,
      type_id: r.expense_type_id, type_name: type?.name ?? null, group_code: type?.group_code ?? null, group_name: nm(type?.group ?? null),
      vendor_id: r.vendor_id, vendor_name: nm(r.vendor as Named), subscription_id: r.subscription_id, subscription_name: (() => { const x = r.subscription as { tool_name: string } | { tool_name: string }[] | null; return (Array.isArray(x) ? x[0]?.tool_name : x?.tool_name) ?? null })(), payee_name: nm(r.payee as Named),
      requested_by: r.requested_by, requester_name: nm(r.requester as Named), waiting_on_id: r.waiting_on_id, waiting_on_name: nm(r.waiting as Named),
      waiting_since: r.waiting_since, internal_approver_id: r.internal_approver_id, commitment_id: r.commitment_id,
      cancelled_reason: r.cancelled_reason, locked: r.locked, restart_internal: r.restart_internal, created_at: r.created_at, updated_at: r.updated_at,
    })
  }
  return out
}

/* ── Checking what the requester typed ───────────────────────────────────────────────────────── */
export interface RequestInput {
  kind: (typeof REQUEST_KINDS)[number]; cost_kind: (typeof COST_KINDS)[number]; event_id: string | null; office_code: string | null
  expense_type_id: string; vendor_id: string | null; subscription_id: string | null; description: string; amount: number; currency: string; due_date: string
  stage: (typeof STAGES)[number]; payment_kind: (typeof PAYMENT_KINDS)[number]; commitment_id: string | null; new_commitment_total: number | null
  urgent: boolean; urgent_reason: string | null
}
const isDate = (s: unknown): s is string => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s))
const inList = <T extends readonly string[]>(list: T, v: unknown): v is T[number] => typeof v === 'string' && (list as readonly string[]).includes(v)

/** Plain checks of the form. Database-backed checks (type active, vendor exists, commitment) are in checkRequestRefs. */
export function parseRequestInput(b: Record<string, unknown> | null): { error: string } | { value: RequestInput } {
  if (!b) return { error: 'Missing details' }
  if (!inList(REQUEST_KINDS, b.kind)) return { error: 'Choose vendor payment, reimbursement or subscription top-up' }
  if (!inList(COST_KINDS, b.cost_kind)) return { error: 'Choose event, office or corporate' }
  if (b.cost_kind === 'event' && !isUuid(b.event_id)) return { error: 'Choose the event' }
  if (b.cost_kind === 'office' && !(typeof b.office_code === 'string' && b.office_code)) return { error: 'Choose the office' }
  if (!isUuid(b.expense_type_id)) return { error: 'Choose the expense type' }
  if (b.kind === 'vendor_payment' && !isUuid(b.vendor_id)) return { error: 'Choose the vendor' }
  if (b.kind === 'top_up' && !isUuid(b.subscription_id)) return { error: 'Choose the subscription' }
  const description = typeof b.description === 'string' ? b.description.trim().replace(/\s+\n/g, '\n').slice(0, 600) : ''
  if (description.length < 3) return { error: 'Describe what the payment is for' }
  const amount = Number(b.amount)
  if (!Number.isFinite(amount) || amount <= 0 || amount > 1e10) return { error: 'Amount must be a positive number' }
  const currency = typeof b.currency === 'string' ? b.currency.trim().toUpperCase() : ''
  if (!/^[A-Z]{3}$/.test(currency)) return { error: 'Currency must be a 3-letter code such as AED, INR, USD' }
  if (!isDate(b.due_date)) return { error: 'Choose the due date' }
  const stage = inList(STAGES, b.stage) ? b.stage : 'planned'
  const payment_kind = b.kind !== 'vendor_payment' ? 'full' : inList(PAYMENT_KINDS, b.payment_kind) ? b.payment_kind : 'full'
  const urgent = b.urgent === true
  const urgent_reason = typeof b.urgent_reason === 'string' ? b.urgent_reason.trim().slice(0, 300) || null : null
  if (urgent && !urgent_reason) return { error: 'Say why this cannot wait for the Wednesday run' }
  const ntotal = b.new_commitment_total === undefined || b.new_commitment_total === null || b.new_commitment_total === '' ? null : Number(b.new_commitment_total)
  if (ntotal !== null && (!Number.isFinite(ntotal) || ntotal <= 0)) return { error: 'The agreed total must be a positive number' }
  return { value: {
    kind: b.kind, cost_kind: b.cost_kind, event_id: b.cost_kind === 'event' ? (b.event_id as string) : null,
    office_code: b.cost_kind === 'office' ? (b.office_code as string) : null, expense_type_id: b.expense_type_id as string,
    vendor_id: b.kind === 'vendor_payment' ? (b.vendor_id as string) : null, subscription_id: (b.kind === 'top_up' || b.kind === 'subscription_renewal') && isUuid(b.subscription_id) ? b.subscription_id : null, description, amount, currency, due_date: b.due_date,
    stage, payment_kind, commitment_id: isUuid(b.commitment_id) ? b.commitment_id : null, new_commitment_total: ntotal,
    urgent, urgent_reason: urgent ? urgent_reason : null,
  } }
}

/** Database-backed checks. Returns an error message, or null when everything the form points at is real and usable. */
export async function checkRequestRefs(v: RequestInput, selfRequestId?: string): Promise<string | null> {
  const { data: t } = await supabaseAdmin.from('fp_expense_types').select('id, active').eq('id', v.expense_type_id).maybeSingle()
  if (!t || !t.active) return 'That expense type is not available'
  if (v.event_id) { const { data } = await supabaseAdmin.from('events').select('id').eq('id', v.event_id).maybeSingle(); if (!data) return 'Unknown event' }
  if (v.office_code) { const { data } = await supabaseAdmin.from('fp_offices').select('code').eq('code', v.office_code).eq('active', true).maybeSingle(); if (!data) return 'Unknown office' }
  if (v.kind === 'top_up') { const { data } = await supabaseAdmin.from('fp_subscriptions').select('id, status').eq('id', v.subscription_id!).maybeSingle(); if (!data || data.status !== 'active') return 'That subscription is not available' }
  if (v.vendor_id) { const { data } = await supabaseAdmin.from('ops_vendors').select('id, active').eq('id', v.vendor_id).maybeSingle(); if (!data || data.active === false) return 'That vendor is not available' }

  if (v.payment_kind === 'full') return null
  if (!v.vendor_id) return 'Part payments need a vendor'
  if (v.payment_kind === 'balance' && !v.commitment_id) return 'Choose which commitment this balance belongs to'
  if (v.commitment_id) {
    const { data: c } = await supabaseAdmin.from('fp_commitments').select('id, vendor_id, currency, agreed_total').eq('id', v.commitment_id).maybeSingle()
    if (!c || c.vendor_id !== v.vendor_id) return 'That commitment belongs to a different vendor'
    if (c.currency !== v.currency) return `That commitment is in ${c.currency}; use the same currency`
    const { data: used } = await supabaseAdmin.from('fp_requests').select('id, amount').eq('commitment_id', c.id).not('status', 'in', '(cancelled,rejected)')
    const sum = (used ?? []).filter(x => x.id !== selfRequestId).reduce((s, x) => s + Number(x.amount), 0)
    if (sum + v.amount > Number(c.agreed_total) + 0.005) return `This would pass the agreed total (${Number(c.agreed_total)} ${c.currency}; ${Math.max(0, Number(c.agreed_total) - sum)} left)`
  } else if (v.new_commitment_total === null) return 'Enter the total agreed with the vendor for this part payment'
  else if (v.new_commitment_total + 0.005 < v.amount) return 'The agreed total cannot be less than this payment'
  return null
}

/** One request with its display names, or null. (Permission is checked by the caller with canSeeRequest.) */
export async function loadRequest(id: string) {
  if (!isUuid(id)) return null
  const { data } = await supabaseAdmin.from('fp_requests').select(REQUEST_SELECT).eq('id', id).maybeSingle()
  return (data as unknown as (RequestRow & Record<string, unknown>) | null)
}
