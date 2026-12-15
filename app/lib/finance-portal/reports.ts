/*
  Reports and the Overview (PRD 5.1, section 4.8 item 12). One definition of each report feeds BOTH the screen and the spreadsheet,
  so the two can never disagree. What a person sees is limited to the requests they may see (visibilityFilter): a requester sees their own,
  a reviewer their office, finance admins / Board / Madhu everything. Amounts are shown in the original currency and in USD
  (the fixed monthly rate; "no rate" if finance has not set one).
*/
import { supabaseAdmin } from '@/app/lib/supabase'
import { type FpContext, can } from './access'
import { REQUEST_SELECT, shapeRequests, visibilityFilter, STATUS_LABEL, type RequestRow } from './requests'
import { workingDaysBetween } from './workflow'
import { dubaiToday, canViewRuns } from './runs'

export type Cell = string | number | null | { n: number; cur: string }
export interface Col { header: string; width: number; date?: boolean }
export interface ReportRow { kind: 'data' | 'group' | 'total'; cells: Cell[] }
export interface Report { key: string; title: string; subtitle: string; columns: Col[]; rows: ReportRow[]; note?: string }
type Shaped = Awaited<ReturnType<typeof shapeRequests>>[number]

export const REPORT_KEYS = ['run', 'pending', 'upcoming', 'renewals', 'monthly', 'vendors', 'forecast'] as const
export type ReportKey = (typeof REPORT_KEYS)[number]
const money = (n: number, cur: string): Cell => ({ n, cur })
const usd = (r: Pick<Shaped, 'amount_usd'>): Cell => (r.amount_usd === null ? 'no rate' : money(r.amount_usd, 'USD'))
const sumBy = <T,>(xs: T[], f: (x: T) => number) => Math.round(xs.reduce((s, x) => s + f(x), 0) * 100) / 100
const addDays = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10)
/** Monday of the week containing this date. */
export const weekStart = (d: string) => { const dow = (new Date(`${d}T00:00:00Z`).getUTCDay() + 6) % 7; return addDays(d, -dow) }
const who = (r: Shaped) => r.vendor_name ?? r.subscription_name ?? r.payee_name ?? ''
const whereOf = (r: Shaped, offices: Map<string, string>) => r.cost_kind === 'event' ? r.event_name ?? 'Event' : r.cost_kind === 'office' ? offices.get(r.office_code ?? '') ?? r.office_code ?? 'Office' : 'Corporate'

async function offices() { const { data } = await supabaseAdmin.from('fp_offices').select('code, name'); return new Map((data ?? []).map(o => [o.code, o.name as string])) }

/** The requests this person may see, filtered further by `build`. */
async function visible(ctx: FpContext, build: (q: ReturnType<typeof base>) => ReturnType<typeof base>): Promise<Shaped[]> {
  let q = build(base())
  const f = visibilityFilter(ctx)
  if (f) q = q.or(f)
  const { data, error } = await q.limit(3000)
  if (error) throw new Error(`Could not load the report: ${error.message}`)
  return shapeRequests((data ?? []) as unknown as (RequestRow & Record<string, unknown>)[])
}
const base = () => supabaseAdmin.from('fp_requests').select(REQUEST_SELECT)

/** Totals by currency, then a USD total. */
function totalRows(label: string, items: Shaped[], width: number, amountCol: number, usdCol: number): ReportRow[] {
  const out: ReportRow[] = []
  const curs = [...new Set(items.map(i => i.currency))].sort()
  for (const c of curs) {
    const cells: Cell[] = Array(width).fill(null); cells[0] = `${label} ${c}`; cells[amountCol] = money(sumBy(items.filter(i => i.currency === c), i => i.amount), c)
    if (c !== 'USD') { const known = items.filter(i => i.currency === c && i.amount_usd !== null); cells[usdCol] = known.length ? money(sumBy(known, i => i.amount_usd as number), 'USD') : null }
    else cells[usdCol] = money(sumBy(items.filter(i => i.currency === 'USD'), i => i.amount), 'USD')
    out.push({ kind: 'total', cells })
  }
  const known = items.filter(i => i.amount_usd !== null), missing = items.length - known.length
  const g: Cell[] = Array(width).fill(null); g[0] = `${label} (USD)${missing ? ` — ${missing} without a rate not counted` : ''}`; g[usdCol] = money(sumBy(known, i => i.amount_usd as number), 'USD')
  out.push({ kind: 'total', cells: g })
  return out
}

/* ── 1. Wednesday payment run ─────────────────────────────────────────────────────────────── */
export async function runReport(ctx: FpContext, runId: string | null): Promise<Report | { error: string; code: number }> {
  if (!canViewRuns(ctx)) return { error: 'Forbidden', code: 403 }
  let run: { id: string; run_date: string; status: string } | null = null
  if (runId) run = (await supabaseAdmin.from('fp_payment_runs').select('id, run_date, status').eq('id', runId).maybeSingle()).data
  else run = (await supabaseAdmin.from('fp_payment_runs').select('id, run_date, status').order('run_date', { ascending: false }).limit(1)).data?.[0] ?? null
  const cols: Col[] = [{ header: 'Reference', width: 12 }, { header: 'Description', width: 40 }, { header: 'Vendor / payee', width: 24 }, { header: 'Expense type', width: 26 }, { header: 'Due', width: 12, date: true },
    { header: 'Amount', width: 18 }, { header: 'Amount in USD', width: 18 }, { header: 'Status', width: 14 }, { header: 'Paid on', width: 12, date: true }, { header: 'Bank reference', width: 20 }]
  if (!run) return { key: 'run', title: 'Wednesday payment run', subtitle: 'No payment run exists yet.', columns: cols, rows: [] }
  const { data: items } = await supabaseAdmin.from('fp_run_items').select('request_id').eq('run_id', run.id)
  const ids = (items ?? []).map(i => i.request_id)
  const { data: rows } = ids.length ? await base().in('id', ids).in('status', ['in_run', 'paid']) : { data: [] }
  const shaped = await shapeRequests((rows ?? []) as unknown as (RequestRow & Record<string, unknown>)[])
  const paidIds = shaped.filter(s => s.status === 'paid').map(s => s.id)
  const { data: pays } = paidIds.length ? await supabaseAdmin.from('fp_payments').select('request_id, paid_date, bank_reference').in('request_id', paidIds) : { data: [] }
  const off = await offices()
  const key = (s: Shaped) => `${s.currency} · ${s.finance_office ? off.get(s.finance_office) ?? s.finance_office : 'No office'}`
  const groups = [...new Set(shaped.map(key))].sort()
  const out: ReportRow[] = []
  for (const g of groups) {
    out.push({ kind: 'group', cells: [g, ...Array(cols.length - 1).fill(null)] })
    for (const s of shaped.filter(x => key(x) === g).sort((a, b) => a.due_date.localeCompare(b.due_date))) {
      const p = (pays ?? []).find(x => x.request_id === s.id)
      out.push({ kind: 'data', cells: [s.ref, s.description, who(s), s.type_name, s.due_date, money(s.amount, s.currency), usd(s), s.status_label, p?.paid_date ?? null, p?.bank_reference ?? null] })
    }
  }
  out.push(...totalRows('Total', shaped, cols.length, 5, 6))
  return { key: 'run', title: `Wednesday payment run — ${run.run_date}`, subtitle: `Run ${run.status === 'open' ? 'open' : 'closed'} · grouped by currency and office · USD at the fixed monthly rate`, columns: cols, rows: out }
}

/* ── 2. Pending approvals ─────────────────────────────────────────────────────────────────── */
export async function pendingReport(ctx: FpContext, now = new Date()): Promise<Report> {
  const shaped = await visible(ctx, q => q.in('status', ['awaiting_internal', 'awaiting_finance', 'awaiting_board', 'sent_back', 'on_hold']))
  const off = await offices()
  const apIds = [...new Set(shaped.map(s => s.internal_approver_id).filter(Boolean))] as string[]
  const { data: ap } = apIds.length ? await supabaseAdmin.from('staff_members').select('id, name').in('id', apIds) : { data: [] }
  const apName = new Map((ap ?? []).map(a => [a.id, a.name as string]))
  const order = ['awaiting_internal', 'awaiting_finance', 'awaiting_board', 'sent_back', 'on_hold']
  const cols: Col[] = [{ header: 'Reference', width: 12 }, { header: 'Description', width: 38 }, { header: 'Raised by', width: 22 }, { header: 'Cost belongs to', width: 22 }, { header: 'Expense type', width: 24 },
    { header: 'Amount', width: 18 }, { header: 'Amount in USD', width: 18 }, { header: 'Step', width: 28 }, { header: 'Waiting on', width: 26 }, { header: 'Waiting since', width: 13, date: true }, { header: 'Working days', width: 10 }, { header: 'Urgent', width: 8 }]
  const rows: ReportRow[] = []
  for (const s of shaped.sort((a, b) => order.indexOf(a.status) - order.indexOf(b.status) || (a.waiting_since ?? '').localeCompare(b.waiting_since ?? ''))) {
    const on = s.waiting_on_name ?? (s.status === 'awaiting_internal' ? apName.get(s.internal_approver_id ?? '') ?? 'Internal approver' : s.status === 'awaiting_finance' ? `Finance reviewer (${s.finance_office ? off.get(s.finance_office) ?? s.finance_office : 'any'})` : s.status === 'awaiting_board' ? 'The Board' : '')
    rows.push({ kind: 'data', cells: [s.ref, s.description, s.requester_name, whereOf(s, off), s.type_name, money(s.amount, s.currency), usd(s), STATUS_LABEL[s.status] ?? s.status, on, s.waiting_since ? s.waiting_since.slice(0, 10) : null, s.waiting_since ? workingDaysBetween(new Date(s.waiting_since), now) : null, s.urgent ? 'Yes' : ''] })
  }
  if (shaped.length) rows.push(...totalRows('Total', shaped, cols.length, 5, 6))
  return { key: 'pending', title: 'Pending approvals', subtitle: `Every open request that is not yet approved · ${shaped.length} request(s) · as at ${dubaiToday(now)}`, columns: cols, rows }
}

/* ── 3. Upcoming payments ─────────────────────────────────────────────────────────────────── */
export async function upcomingReport(ctx: FpContext, weeks: number, now = new Date()): Promise<Report> {
  const w = [4, 6, 8].includes(weeks) ? weeks : 8
  const today = dubaiToday(now), end = addDays(today, w * 7)
  const shaped = await visible(ctx, q => q.in('status', ['awaiting_internal', 'awaiting_finance', 'awaiting_board', 'sent_back', 'on_hold', 'approved', 'in_run']).lte('due_date', end))
  const off = await offices()
  const cols: Col[] = [{ header: 'Reference', width: 12 }, { header: 'Due', width: 12, date: true }, { header: 'Description', width: 38 }, { header: 'Vendor / payee', width: 24 }, { header: 'Cost belongs to', width: 22 },
    { header: 'Expense type', width: 24 }, { header: 'Amount', width: 18 }, { header: 'Amount in USD', width: 18 }, { header: 'Status', width: 28 }]
  const rows: ReportRow[] = []
  const section = (label: string, items: Shaped[]) => {
    if (!items.length) return
    rows.push({ kind: 'group', cells: [label, ...Array(cols.length - 1).fill(null)] })
    for (const s of items.sort((a, b) => a.due_date.localeCompare(b.due_date))) rows.push({ kind: 'data', cells: [s.ref, s.due_date, s.description, who(s), whereOf(s, off), s.type_name, money(s.amount, s.currency), usd(s), s.status_label] })
    const known = items.filter(i => i.amount_usd !== null)
    const t: Cell[] = Array(cols.length).fill(null); t[0] = `Subtotal (USD)${known.length < items.length ? ` — ${items.length - known.length} without a rate not counted` : ''}`; t[7] = money(sumBy(known, i => i.amount_usd as number), 'USD'); rows.push({ kind: 'total', cells: t })
  }
  section('Overdue (due date has passed, not paid)', shaped.filter(s => s.due_date < today))
  const upcoming = shaped.filter(s => s.due_date >= today)
  for (const ws of [...new Set(upcoming.map(s => weekStart(s.due_date)))].sort()) section(`Week starting ${ws}`, upcoming.filter(s => weekStart(s.due_date) === ws))
  if (shaped.length) rows.push(...totalRows('Total', shaped, cols.length, 6, 7))
  return { key: 'upcoming', title: 'Upcoming payments', subtitle: `Due in the next ${w} weeks (to ${end}), plus anything overdue · not yet paid · ${shaped.length} request(s)`, columns: cols, rows }
}

/* ── 4. Subscription renewals ─────────────────────────────────────────────────────────────── */
export async function renewalsReport(ctx: FpContext, days = 60, now = new Date()): Promise<Report> {
  const today = dubaiToday(now), end = addDays(today, days)
  let q = supabaseAdmin.from('fp_subscriptions').select('id, tool_name, owner_staff_id, billing_cycle, next_renewal_date, amount, currency, card_last4, owner:owner_staff_id(name)').eq('status', 'active')
    .in('billing_cycle', ['monthly', 'yearly']).lte('next_renewal_date', end).order('next_renewal_date')
  if (!can.seeAll(ctx)) q = q.eq('owner_staff_id', ctx.staffId)
  const { data: subs } = await q
  const ids = (subs ?? []).map(s => s.id)
  const { data: reqs } = ids.length ? await supabaseAdmin.from('fp_requests').select('id, number, subscription_id, status, due_date').in('subscription_id', ids).eq('kind', 'subscription_renewal') : { data: [] }
  const { getRateToUsd } = await import('./fx')
  const cols: Col[] = [{ header: 'Tool', width: 28 }, { header: 'Owner', width: 22 }, { header: 'Billing', width: 12 }, { header: 'Renews on', width: 13, date: true }, { header: 'Amount', width: 18 }, { header: 'Amount in USD', width: 18 }, { header: 'Card', width: 10 }, { header: 'Renewal request', width: 14 }, { header: 'Status', width: 28 }]
  const rows: ReportRow[] = []; const usdTotal: number[] = []; let missing = 0
  for (const s of subs ?? []) {
    const o = s.owner as { name: string } | { name: string }[] | null
    const fx = await getRateToUsd(s.currency, s.next_renewal_date!)
    const r = (reqs ?? []).find(x => x.subscription_id === s.id && x.due_date === s.next_renewal_date)
    if (fx) usdTotal.push(Number(s.amount) * fx.rate); else missing++
    rows.push({ kind: 'data', cells: [s.tool_name, (Array.isArray(o) ? o[0]?.name : o?.name) ?? 'not set', s.billing_cycle === 'yearly' ? 'Yearly' : 'Monthly', s.next_renewal_date, money(Number(s.amount), s.currency), fx ? money(Math.round(Number(s.amount) * fx.rate * 100) / 100, 'USD') : 'no rate', s.card_last4 ? `••••${s.card_last4}` : null,
      r ? `FP-${String(r.number).padStart(6, '0')}` : null, r ? STATUS_LABEL[r.status] ?? r.status : s.next_renewal_date! < today ? 'Date has passed — update it' : 'Not raised yet (raised 14 days before)'] })
  }
  if (rows.length) { const t: Cell[] = Array(cols.length).fill(null); t[0] = `Total (USD)${missing ? ` — ${missing} without a rate not counted` : ''}`; t[5] = money(Math.round(usdTotal.reduce((a, b) => a + b, 0) * 100) / 100, 'USD'); rows.push({ kind: 'total', cells: t }) }
  return { key: 'renewals', title: 'Subscription renewals', subtitle: `Active subscriptions renewing in the next ${days} days (to ${end}) · usage-credit tools are not listed · ${rows.length ? rows.length - 1 : 0} renewal(s)`, columns: cols, rows }
}

export async function buildReport(ctx: FpContext, key: ReportKey, p: { runId?: string | null; weeks?: number; year?: number; eventId?: string | null }): Promise<Report | { error: string; code: number }> {
  if (key === 'run') return runReport(ctx, p.runId ?? null)
  if (key === 'pending') return pendingReport(ctx)
  if (key === 'upcoming') return upcomingReport(ctx, p.weeks ?? 8)
  if (key === 'monthly' || key === 'vendors' || key === 'forecast') {
    const b = await import('./reports-budget')
    const year = p.year && p.year >= 2024 && p.year <= 2100 ? p.year : new Date().getUTCFullYear()
    return key === 'monthly' ? b.monthlySpendReport(ctx, year) : key === 'vendors' ? b.vendorBalancesReport(ctx) : b.forecastReport(ctx, year, p.eventId ?? null)
  }
  return renewalsReport(ctx)
}

/* ── Overview ─────────────────────────────────────────────────────────────────────────────── */
export async function overviewData(ctx: FpContext, now = new Date()) {
  const today = dubaiToday(now)
  const all = await visible(ctx, q => q.in('status', ['awaiting_internal', 'awaiting_finance', 'awaiting_board', 'sent_back', 'on_hold', 'approved', 'in_run']))
  const usdOf = (xs: Shaped[]) => ({ count: xs.length, usd: sumBy(xs.filter(x => x.amount_usd !== null), x => x.amount_usd as number), no_rate: xs.filter(x => x.amount_usd === null).length })
  const buckets = ['awaiting_internal', 'awaiting_finance', 'awaiting_board', 'sent_back', 'on_hold', 'approved', 'in_run']
  const waiting = Object.fromEntries(buckets.map(b => [b, usdOf(all.filter(x => x.status === b))]))
  const upcoming = all.filter(x => x.due_date >= today && x.due_date <= addDays(today, 28))
  const weeks = [...new Set(upcoming.map(x => weekStart(x.due_date)))].sort().map(ws => ({ week_start: ws, ...usdOf(upcoming.filter(x => weekStart(x.due_date) === ws)) }))
  const overdue = usdOf(all.filter(x => x.due_date < today))
  let run = null
  if (canViewRuns(ctx)) {
    const r = (await supabaseAdmin.from('fp_payment_runs').select('id, run_date, status').eq('status', 'open').order('run_date').limit(1)).data?.[0]
    if (r) {
      const { data: it } = await supabaseAdmin.from('fp_run_items').select('request_id').eq('run_id', r.id)
      const ids = (it ?? []).map(i => i.request_id)
      const { data: rows } = ids.length ? await base().in('id', ids).in('status', ['in_run', 'paid']) : { data: [] }
      const sh = await shapeRequests((rows ?? []) as unknown as (RequestRow & Record<string, unknown>)[])
      const to_pay = sh.filter(x => x.status === 'in_run'), paid = sh.filter(x => x.status === 'paid')
      const byCur = [...new Set(sh.map(x => x.currency))].sort().map(c => ({ currency: c, to_pay: sumBy(to_pay.filter(x => x.currency === c), x => x.amount), paid: sumBy(paid.filter(x => x.currency === c), x => x.amount) }))
      run = { id: r.id, run_date: r.run_date, to_pay: usdOf(to_pay), paid: usdOf(paid), by_currency: byCur }
    }
  }
  const ren = await renewalsReport(ctx, 30, now)
  const renewals = ren.rows.filter(r => r.kind === 'data').map(r => ({ tool: r.cells[0], date: r.cells[3], amount: r.cells[4], status: r.cells[8] }))
  return { today, run, waiting, upcoming_weeks: weeks, overdue, renewals }
}
