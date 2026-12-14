/*
  Finance Portal budgets (Release 1b, PRD 3.6). One place that works out the four numbers for every budget line:
    Budget      what was planned (for an office/corporate set, only once the Board has approved it)
    Committed   requests approved but not yet paid        (status approved, in_run)
    Paid        requests paid                              (status paid, at the rate stored when it was paid)
    Remaining   Budget - Committed - Paid
  plus "In approval" (requests still moving through approval) which only the forecast uses.
  Everything here is in USD, using the fixed monthly rate (fx.ts); a missing rate falls back to the nearest earlier month,
  and an amount with no rate at all is left out and counted in `no_rate`.
  Budget warnings WARN, they never block.
*/
import { supabaseAdmin } from '@/app/lib/supabase'
import { type FpContext, can } from './access'
import { getRateToUsd, monthStart } from './fx'

export const COMMITTED = ['approved', 'in_run'] as const
export const IN_APPROVAL = ['awaiting_internal', 'awaiting_finance', 'awaiting_board', 'on_hold', 'sent_back'] as const
const r2 = (n: number) => Math.round(n * 100) / 100

export interface BudgetSet {
  id: string; scope: 'event' | 'office' | 'corporate'; event_id: string | null; office_code: string | null; year: number | null
  currency: string; status: string; revision_pending: boolean; revision_reason: string | null
  submitted_by: string | null; submitted_at: string | null; reviewed_by: string | null; reviewed_at: string | null
  approved_by: string | null; approved_at: string | null; created_at: string; updated_at: string
}
export interface BudgetLine {
  id: string; set_id: string; expense_type_id: string; period: string
  amount: number; original_amount: number | null; proposed_amount: number | null; note: string | null
}

export const SET_COLS = 'id, scope, event_id, office_code, year, currency, status, revision_pending, revision_reason, submitted_by, submitted_at, reviewed_by, reviewed_at, approved_by, approved_at, created_at, updated_at'
export const LINE_COLS = 'id, set_id, expense_type_id, period, amount, original_amount, proposed_amount, note'

/* ── Who may do what ─────────────────────────────────────────────────────────────────────────── */
/** Anyone who may see budgets at all (numbers only; the approval screens show the budget box to every approver). */
export const canViewBudgets = (c: FpContext) => can.seeAll(c) || can.anyReviewer(c) || c.roles.has('budget_owner')

/** May enter / change an EVENT breakdown: finance admin, a budget owner, or the event's coordinator / finance owner. */
export async function canEditEventBudget(c: FpContext, eventId: string): Promise<boolean> {
  if (can.financeAdmin(c) || c.roles.has('budget_owner')) return true
  const { data } = await supabaseAdmin.from('events').select('sp_coordinator_staff_id, finance_owner_id').eq('id', eventId).maybeSingle()
  return !!data && (data.sp_coordinator_staff_id === c.staffId || data.finance_owner_id === c.staffId)
}

/** May see this budget set: anyone who sees budgets, or (event sets) the people who may edit that event's breakdown. */
export async function canViewSet(c: FpContext, set: Pick<BudgetSet, 'scope' | 'event_id'>): Promise<boolean> {
  if (canViewBudgets(c)) return true
  return set.scope === 'event' && !!set.event_id && (await canEditEventBudget(c, set.event_id))
}

/* ── Rates (cached per call) ─────────────────────────────────────────────────────────────────── */
export function rateCache() {
  const m = new Map<string, number | null>()
  return async (currency: string, date: string): Promise<number | null> => {
    const k = `${currency.toUpperCase()}|${date.slice(0, 7)}`
    if (!m.has(k)) m.set(k, (await getRateToUsd(currency, date))?.rate ?? null)
    return m.get(k) ?? null
  }
}

/* ── The numbers for one budget set ──────────────────────────────────────────────────────────── */
export interface Cells { budget: number; original: number | null; proposed: number | null; committed: number; paid: number; in_approval: number }
export interface TypeRow extends Cells {
  type_id: string; type_name: string; group_code: string; group_name: string
  remaining: number; months: { period: string; budget: number; original: number | null; proposed: number | null; committed: number; paid: number; in_approval: number; remaining: number }[]
}
export interface SetNumbers {
  set: BudgetSet; label: string; budget_in_force: boolean; no_rate: number
  types: TypeRow[]
  totals: Cells & { remaining: number }
  /** Events only: how the breakdown compares with the Staff Portal total. */
  staff_portal: null | { total: number | null; currency: string | null; breakdown_total: number; breakdown_currency: string; difference: number | null; matches: boolean | null; note: string }
}

/** Is this set's budget counted when comparing spend? Office/corporate: only once the Board approved it. Events: once submitted. */
const inForce = (s: BudgetSet) => (s.scope === 'event' ? s.status !== 'draft' : s.status === 'approved')

/** Which requests count against a set. */
function requestFilter(s: BudgetSet) {
  let q = supabaseAdmin.from('fp_requests')
    .select('id, amount, currency, due_date, status, expense_type_id, payment:fp_payments(amount_paid, currency, rate_to_usd, paid_date)')
    .in('status', [...COMMITTED, ...IN_APPROVAL, 'paid'])
  if (s.scope === 'event') q = q.eq('cost_kind', 'event').eq('event_id', s.event_id as string)
  else if (s.scope === 'office') q = q.eq('cost_kind', 'office').eq('office_code', s.office_code as string).gte('due_date', `${s.year}-01-01`).lte('due_date', `${s.year}-12-31`)
  else q = q.eq('cost_kind', 'corporate').gte('due_date', `${s.year}-01-01`).lte('due_date', `${s.year}-12-31`)
  return q
}

type PayRow = { amount_paid: number; currency: string; rate_to_usd: number; paid_date: string }
export interface SpendItem { type_id: string; month: string; layer: 'committed' | 'paid' | 'in_approval'; usd: number; request_id: string }

/** All spend against a set as USD items (unrated ones are skipped and counted). */
export async function spendFor(s: BudgetSet, excludeRequestId?: string): Promise<{ items: SpendItem[]; no_rate: number }> {
  const { data } = await requestFilter(s)
  const rate = rateCache()
  const items: SpendItem[] = []; let no_rate = 0
  for (const r of (data ?? []) as unknown as { id: string; amount: number; currency: string; due_date: string; status: string; expense_type_id: string; payment: PayRow | PayRow[] | null }[]) {
    if (r.id === excludeRequestId) continue
    if (r.status === 'paid') {
      const p = Array.isArray(r.payment) ? r.payment[0] : r.payment
      if (p) { items.push({ type_id: r.expense_type_id, month: monthStart(p.paid_date), layer: 'paid', usd: Number(p.amount_paid) * Number(p.rate_to_usd), request_id: r.id }); continue }
    }
    const fx = await rate(r.currency, r.due_date)
    if (fx === null) { no_rate++; continue }
    items.push({ type_id: r.expense_type_id, month: monthStart(r.due_date), layer: r.status === 'paid' ? 'paid' : (COMMITTED as readonly string[]).includes(r.status) ? 'committed' : 'in_approval', usd: Number(r.amount) * fx, request_id: r.id })
  }
  return { items, no_rate }
}

async function typeNames(): Promise<Map<string, { name: string; group_code: string; group_name: string }>> {
  const { data } = await supabaseAdmin.from('fp_expense_types').select('id, name, group_code, group:group_code(name)')
  const m = new Map<string, { name: string; group_code: string; group_name: string }>()
  for (const t of (data ?? []) as unknown as { id: string; name: string; group_code: string; group: { name: string } | { name: string }[] | null }[]) {
    const g = Array.isArray(t.group) ? t.group[0] : t.group
    m.set(t.id, { name: t.name, group_code: t.group_code, group_name: g?.name ?? t.group_code })
  }
  return m
}

export async function setLabel(s: BudgetSet): Promise<string> {
  if (s.scope === 'corporate') return `Corporate ${s.year}`
  if (s.scope === 'office') { const { data } = await supabaseAdmin.from('fp_offices').select('name').eq('code', s.office_code as string).maybeSingle(); return `${data?.name ?? s.office_code} ${s.year}` }
  const { data } = await supabaseAdmin.from('events').select('name').eq('id', s.event_id as string).maybeSingle()
  return data?.name ?? 'Event'
}

export async function computeSet(s: BudgetSet, lines: BudgetLine[]): Promise<SetNumbers> {
  const rate = rateCache()
  const force = inForce(s)
  const names = await typeNames()
  const { items, no_rate } = await spendFor(s)
  let noRate = no_rate
  // Budget lines to USD (each at the rate of its own month).
  const key = (t: string, p: string) => `${t}|${p}`
  const cell = new Map<string, Cells>()
  const get = (t: string, p: string): Cells => { const k = key(t, p); if (!cell.has(k)) cell.set(k, { budget: 0, original: null, proposed: null, committed: 0, paid: 0, in_approval: 0 }); return cell.get(k) as Cells }
  for (const l of lines) {
    const fx = await rate(s.currency, l.period)
    if (fx === null) { noRate++; continue }
    const c = get(l.expense_type_id, l.period)
    c.budget += force ? Number(l.amount) * fx : 0
    if (l.original_amount !== null) c.original = (c.original ?? 0) + Number(l.original_amount) * fx
    if (l.proposed_amount !== null) c.proposed = (c.proposed ?? 0) + Number(l.proposed_amount) * fx
  }
  for (const it of items) get(it.type_id, it.month)[it.layer] += it.usd
  const byType = new Map<string, TypeRow>()
  for (const [k, c] of cell) {
    const [t, p] = k.split('|')
    if (!byType.has(t)) {
      const n = names.get(t)
      byType.set(t, { type_id: t, type_name: n?.name ?? 'Unknown', group_code: n?.group_code ?? '', group_name: n?.group_name ?? '', budget: 0, original: null, proposed: null, committed: 0, paid: 0, in_approval: 0, remaining: 0, months: [] })
    }
    const row = byType.get(t) as TypeRow
    row.months.push({ period: p, budget: r2(c.budget), original: c.original === null ? null : r2(c.original), proposed: c.proposed === null ? null : r2(c.proposed), committed: r2(c.committed), paid: r2(c.paid), in_approval: r2(c.in_approval), remaining: r2(c.budget - c.committed - c.paid) })
    row.budget += c.budget; row.committed += c.committed; row.paid += c.paid; row.in_approval += c.in_approval
    if (c.original !== null) row.original = (row.original ?? 0) + c.original
    if (c.proposed !== null) row.proposed = (row.proposed ?? 0) + c.proposed
  }
  const types = [...byType.values()].map(r => ({ ...r, budget: r2(r.budget), committed: r2(r.committed), paid: r2(r.paid), in_approval: r2(r.in_approval), original: r.original === null ? null : r2(r.original), proposed: r.proposed === null ? null : r2(r.proposed), remaining: r2(r.budget - r.committed - r.paid), months: r.months.sort((a, b) => a.period.localeCompare(b.period)) }))
    .sort((a, b) => a.group_name.localeCompare(b.group_name) || a.type_name.localeCompare(b.type_name))
  const sum = (f: (t: TypeRow) => number) => r2(types.reduce((a, t) => a + f(t), 0))
  const anyOrig = types.some(t => t.original !== null), anyProp = types.some(t => t.proposed !== null)
  const totals = { budget: sum(t => t.budget), original: anyOrig ? sum(t => t.original ?? 0) : null, proposed: anyProp ? sum(t => t.proposed ?? 0) : null, committed: sum(t => t.committed), paid: sum(t => t.paid), in_approval: sum(t => t.in_approval), remaining: 0 }
  totals.remaining = r2(totals.budget - totals.committed - totals.paid)

  let staff_portal: SetNumbers['staff_portal'] = null
  if (s.scope === 'event') {
    const { data: ev } = await supabaseAdmin.from('events').select('sp_budget, sp_currency').eq('id', s.event_id as string).maybeSingle()
    // The breakdown total in the SET currency (not USD) so a perfectly matching breakdown is not flagged by rounding in conversion.
    const breakdown = r2(lines.reduce((a, l) => a + Number(l.amount), 0))
    const spTotal = ev?.sp_budget === null || ev?.sp_budget === undefined ? null : Number(ev.sp_budget)
    const spCur = (ev?.sp_currency as string | null) ?? null
    let diff: number | null = null, note = ''
    if (spTotal === null) note = 'The Staff Portal has not sent a budget for this event yet.'
    else if (!spCur || spCur.toUpperCase() === s.currency.toUpperCase()) { diff = r2(breakdown - spTotal); note = diff === 0 ? 'The breakdown adds up to the Staff Portal total.' : diff > 0 ? `The breakdown is ${Math.abs(diff).toLocaleString('en-US')} ${s.currency} MORE than the Staff Portal total.` : `The breakdown is ${Math.abs(diff).toLocaleString('en-US')} ${s.currency} LESS than the Staff Portal total.` }
    else note = `The Staff Portal total is in ${spCur} but this breakdown is in ${s.currency}. Use ${spCur} for the breakdown so the two can be compared.`
    staff_portal = { total: spTotal, currency: spCur, breakdown_total: breakdown, breakdown_currency: s.currency, difference: diff, matches: diff === null ? null : Math.abs(diff) < 0.5, note }
  }
  return { set: s, label: await setLabel(s), budget_in_force: force, no_rate: noRate, types, totals, staff_portal }
}

export async function loadSetWithLines(id: string): Promise<{ set: BudgetSet; lines: BudgetLine[] } | null> {
  const { data: set } = await supabaseAdmin.from('fp_budget_sets').select(SET_COLS).eq('id', id).maybeSingle()
  if (!set) return null
  const { data: lines } = await supabaseAdmin.from('fp_budget_lines').select(LINE_COLS).eq('set_id', id).order('period')
  return { set: set as unknown as BudgetSet, lines: ((lines ?? []) as unknown as BudgetLine[]).map(l => ({ ...l, amount: Number(l.amount), original_amount: l.original_amount === null ? null : Number(l.original_amount), proposed_amount: l.proposed_amount === null ? null : Number(l.proposed_amount) })) }
}

/* ── The budget box on an approval screen ────────────────────────────────────────────────────── */
export interface BoxRow { label: string; budget: number | null; committed: number; paid: number; this_request: number; remaining_after: number | null; over_by: number | null }
export interface BudgetBox {
  state: 'ok' | 'no_budget' | 'not_ready' | 'no_rate'
  message: string
  where: string
  set_id: string | null
  rows: BoxRow[]
  /** "Originally $40,000, revised to $48,000" for the expense type, when a revision was approved. */
  revised_note: string | null
}

type BoxRequest = { id: string; cost_kind: string; event_id: string | null; office_code: string | null; expense_type_id: string; amount: number; currency: string; due_date: string; status: string }

export async function budgetBoxFor(r: BoxRequest): Promise<BudgetBox> {
  const empty = (state: BudgetBox['state'], message: string, where = '', set_id: string | null = null): BudgetBox => ({ state, message, where, set_id, rows: [], revised_note: null })
  const year = Number(r.due_date.slice(0, 4))
  let q = supabaseAdmin.from('fp_budget_sets').select(SET_COLS)
  if (r.cost_kind === 'event') q = q.eq('scope', 'event').eq('event_id', r.event_id as string)
  else if (r.cost_kind === 'office') q = q.eq('scope', 'office').eq('office_code', r.office_code as string).eq('year', year)
  else q = q.eq('scope', 'corporate').eq('year', year)
  const { data: setRow } = await q.maybeSingle()
  const where = r.cost_kind === 'event' ? 'this event' : r.cost_kind === 'office' ? `${r.office_code} ${year}` : `corporate ${year}`
  if (!setRow) return empty('no_budget', `There is no budget entered for ${where} yet.`, where)
  const s = setRow as unknown as BudgetSet
  if (!inForce(s)) return empty('not_ready', r.cost_kind === 'event' ? 'The budget breakdown for this event has not been submitted yet.' : `The ${where} budget has not been approved by the Board yet.`, where, s.id)
  const full = await loadSetWithLines(s.id)
  if (!full) return empty('no_budget', `There is no budget entered for ${where} yet.`, where)
  const rate = rateCache()
  const fxReq = await rate(r.currency, r.due_date)
  if (fxReq === null) return empty('no_rate', `There is no exchange rate for ${r.currency} yet, so the budget cannot be compared. Ask finance to set it.`, where, s.id)
  const thisUsd = r2(Number(r.amount) * fxReq)
  const { items } = await spendFor(s, r.id)
  const month = monthStart(r.due_date)

  const lineUsd = async (lines: BudgetLine[]) => { let t = 0; for (const l of lines) { const fx = await rate(s.currency, l.period); if (fx !== null) t += Number(l.amount) * fx } return t }
  const typeLines = full.lines.filter(l => l.expense_type_id === r.expense_type_id)
  const names = await typeNames()
  const tn = names.get(r.expense_type_id)?.name ?? 'This expense type'
  const rows: BoxRow[] = []
  const mk = (label: string, budget: number, spend: SpendItem[]): BoxRow => {
    const committed = r2(spend.filter(x => x.layer === 'committed').reduce((a, x) => a + x.usd, 0))
    const paid = r2(spend.filter(x => x.layer === 'paid').reduce((a, x) => a + x.usd, 0))
    const after = r2(budget - committed - paid - thisUsd)
    return { label, budget: r2(budget), committed, paid, this_request: thisUsd, remaining_after: after, over_by: after < 0 ? r2(-after) : null }
  }
  const ofType = items.filter(x => x.type_id === r.expense_type_id)
  if (s.scope === 'event') {
    rows.push(mk(`${tn}${typeLines.length ? '' : ' (not in the breakdown)'}`, await lineUsd(typeLines), ofType))
    rows.push(mk('Whole event budget', await lineUsd(full.lines), items))
  } else {
    rows.push(mk(`${tn}, ${new Date(month + 'T00:00:00Z').toLocaleString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' })}`, await lineUsd(typeLines.filter(l => l.period === month)), ofType.filter(x => x.month === month)))
    rows.push(mk(`${tn}, year ${year}`, await lineUsd(typeLines), ofType))
  }
  let revised_note: string | null = null
  const withOrig = typeLines.filter(l => l.original_amount !== null)
  if (withOrig.length) {
    const orig = withOrig.reduce((a, l) => a + (l.original_amount as number), 0), cur = withOrig.reduce((a, l) => a + l.amount, 0)
    if (Math.abs(orig - cur) >= 0.005) revised_note = `Originally ${orig.toLocaleString('en-US')} ${s.currency}, revised to ${cur.toLocaleString('en-US')} ${s.currency}`
  }
  return { state: 'ok', message: '', where, set_id: s.id, rows, revised_note }
}
