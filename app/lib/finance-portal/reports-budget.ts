/*
  Release 1b reports (PRD 3.6): monthly spend, vendor balances, forecast. Same shape as reports.ts so the screen and the spreadsheet agree.
  All money in these three is USD at the fixed monthly rate (vendor balances also show the original currency); an item with no rate is left out and counted
  in the subtitle. Every figure comes from the same requests the approval screens use, so a report can never disagree with a request.
*/
import { supabaseAdmin } from '@/app/lib/supabase'
import { type FpContext, can } from './access'
import { monthStart } from './fx'
import { COMMITTED, IN_APPROVAL, rateCache, loadSetWithLines, computeSet, spendFor, setLabel, SET_COLS, type BudgetSet } from './budgets'
import type { Report, ReportRow, Cell, Col } from './reports'

const money = (n: number, cur = 'USD'): Cell => ({ n: Math.round(n * 100) / 100, cur })
const r2 = (n: number) => Math.round(n * 100) / 100
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
export const canBudgetReports = (c: FpContext) => can.overview(c)
const deny = { error: 'Budget reports are for finance, the Board and finance viewers', code: 403 }

/* ── Monthly spend ─────────────────────────────────────────────────────────────────────────── */
export async function monthlySpendReport(ctx: FpContext, year: number): Promise<Report | { error: string; code: number }> {
  if (!canBudgetReports(ctx)) return deny
  const rate = rateCache()
  const { data: types } = await supabaseAdmin.from('fp_expense_types').select('id, group:group_code(name)')
  const groupOf = new Map<string, string>()
  for (const t of (types ?? []) as unknown as { id: string; group: { name: string } | { name: string }[] | null }[]) groupOf.set(t.id, (Array.isArray(t.group) ? t.group[0]?.name : t.group?.name) ?? 'Other')
  const cell = new Map<string, { paid: number; committed: number; in_approval: number }>()   // `${month}|${group}`
  const add = (m: string, g: string, k: 'paid' | 'committed' | 'in_approval', v: number) => { const key = `${m}|${g}`; const c = cell.get(key) ?? { paid: 0, committed: 0, in_approval: 0 }; c[k] += v; cell.set(key, c) }
  let missing = 0
  const { data: open } = await supabaseAdmin.from('fp_requests').select('id, amount, currency, due_date, status, expense_type_id')
    .in('status', [...COMMITTED, ...IN_APPROVAL]).gte('due_date', `${year}-01-01`).lte('due_date', `${year}-12-31`)
  for (const r of open ?? []) {
    const fx = await rate(r.currency, r.due_date)
    if (fx === null) { missing++; continue }
    add(monthStart(r.due_date), groupOf.get(r.expense_type_id) ?? 'Other', (COMMITTED as readonly string[]).includes(r.status) ? 'committed' : 'in_approval', Number(r.amount) * fx)
  }
  const { data: paid } = await supabaseAdmin.from('fp_payments').select('amount_paid, rate_to_usd, paid_date, request:request_id(expense_type_id)').gte('paid_date', `${year}-01-01`).lte('paid_date', `${year}-12-31`)
  for (const p of (paid ?? []) as unknown as { amount_paid: number; rate_to_usd: number; paid_date: string; request: { expense_type_id: string } | { expense_type_id: string }[] | null }[]) {
    const rq = Array.isArray(p.request) ? p.request[0] : p.request
    add(monthStart(p.paid_date), groupOf.get(rq?.expense_type_id ?? '') ?? 'Other', 'paid', Number(p.amount_paid) * Number(p.rate_to_usd))
  }
  const cols: Col[] = [{ header: 'Month', width: 16 }, { header: 'Expense group', width: 34 }, { header: 'Paid (USD)', width: 18 }, { header: 'Approved, not paid (USD)', width: 24 }, { header: 'In approval (USD)', width: 20 }, { header: 'Total (USD)', width: 18 }]
  const rows: ReportRow[] = []
  const grand = { paid: 0, committed: 0, in_approval: 0 }
  for (let m = 1; m <= 12; m++) {
    const ms = `${year}-${String(m).padStart(2, '0')}-01`
    const groups = [...new Set([...cell.keys()].filter(k => k.startsWith(ms)).map(k => k.split('|')[1]))].sort()
    if (!groups.length) continue
    const sub = { paid: 0, committed: 0, in_approval: 0 }
    for (const g of groups) {
      const c = cell.get(`${ms}|${g}`)!
      rows.push({ kind: 'data', cells: [MONTHS[m - 1], g, money(c.paid), money(c.committed), money(c.in_approval), money(c.paid + c.committed + c.in_approval)] })
      sub.paid += c.paid; sub.committed += c.committed; sub.in_approval += c.in_approval
    }
    rows.push({ kind: 'total', cells: [`${MONTHS[m - 1]} total`, null, money(sub.paid), money(sub.committed), money(sub.in_approval), money(sub.paid + sub.committed + sub.in_approval)] })
    grand.paid += sub.paid; grand.committed += sub.committed; grand.in_approval += sub.in_approval
  }
  if (rows.length) rows.push({ kind: 'total', cells: [`Total ${year}`, null, money(grand.paid), money(grand.committed), money(grand.in_approval), money(grand.paid + grand.committed + grand.in_approval)] })
  return { key: 'monthly', title: `Monthly spend ${year}`, subtitle: `Paid is counted in the month it was paid; approved and in-approval requests in the month they are due · USD at the monthly rate${missing ? ` · ${missing} request(s) without a rate are not counted` : ''}`, columns: cols, rows }
}

/* ── Vendor balances ───────────────────────────────────────────────────────────────────────── */
export async function vendorBalancesReport(ctx: FpContext): Promise<Report | { error: string; code: number }> {
  if (!canBudgetReports(ctx)) return deny
  const { data: cm } = await supabaseAdmin.from('fp_commitments').select('id, description, agreed_total, currency, vendor:vendor_id(name)').order('created_at')
  const ids = (cm ?? []).map(c => c.id)
  const { data: reqs } = ids.length ? await supabaseAdmin.from('fp_requests').select('commitment_id, amount, status').in('commitment_id', ids).not('status', 'in', '(cancelled,rejected)') : { data: [] }
  const cols: Col[] = [{ header: 'Vendor', width: 28 }, { header: 'What was agreed', width: 38 }, { header: 'Agreed', width: 18 }, { header: 'Paid so far', width: 18 }, { header: 'Approved, not paid', width: 20 }, { header: 'In approval', width: 16 }, { header: 'Balance due', width: 18 }, { header: 'Not requested yet', width: 20 }]
  const rows: ReportRow[] = []
  const byCur = new Map<string, number[]>()
  for (const c of (cm ?? []) as unknown as { id: string; description: string; agreed_total: number; currency: string; vendor: { name: string } | { name: string }[] | null }[]) {
    const mine = (reqs ?? []).filter(r => r.commitment_id === c.id)
    const sum = (f: (s: string) => boolean) => mine.filter(r => f(r.status)).reduce((a, r) => a + Number(r.amount), 0)
    const agreed = Number(c.agreed_total), paid = sum(s => s === 'paid'), comm = sum(s => (COMMITTED as readonly string[]).includes(s)), inap = sum(s => (IN_APPROVAL as readonly string[]).includes(s) || s === 'planned')
    const balance = Math.max(0, agreed - paid), notReq = Math.max(0, agreed - paid - comm - inap)
    const v = Array.isArray(c.vendor) ? c.vendor[0]?.name : c.vendor?.name
    rows.push({ kind: 'data', cells: [v ?? 'Unknown vendor', c.description, money(agreed, c.currency), money(paid, c.currency), money(comm, c.currency), money(inap, c.currency), money(balance, c.currency), money(notReq, c.currency)] })
    const t = byCur.get(c.currency) ?? [0, 0, 0, 0, 0, 0]; [agreed, paid, comm, inap, balance, notReq].forEach((x, i) => { t[i] += x }); byCur.set(c.currency, t)
  }
  for (const [cur, t] of byCur) rows.push({ kind: 'total', cells: [`Total ${cur}`, null, ...t.map(x => money(x, cur))] })
  return { key: 'vendors', title: 'Vendor balances', subtitle: `What was agreed with each vendor, what is paid and what is still owed · amounts in the currency agreed with the vendor · ${(cm ?? []).length} agreement(s)`, columns: cols, rows,
    note: 'Balance due = agreed minus paid. Part payments are linked to the agreement when the request is raised.' }
}

/* ── Forecast: Paid + Approved not paid + In approval + Budgeted not yet requested ─────────── */
export interface ForecastMonth { month: string; paid: number; committed: number; in_approval: number; not_requested: number; total: number; budget: number }
export async function forecastData(setIds: BudgetSet[], year: number): Promise<{ set: BudgetSet; label: string; months: ForecastMonth[]; no_rate: number }[]> {
  const rate = rateCache()
  const out = []
  for (const s of setIds) {
    const full = await loadSetWithLines(s.id); if (!full) continue
    const label = await setLabel(s)
    const { items, no_rate } = await spendFor(s)
    const acc = new Map<string, ForecastMonth>()
    const m = (month: string) => { if (!acc.has(month)) acc.set(month, { month, paid: 0, committed: 0, in_approval: 0, not_requested: 0, total: 0, budget: 0 }); return acc.get(month)! }
    const typeBudget = new Map<string, { month: string; usd: number }[]>()
    let nr = no_rate
    for (const l of full.lines) {
      const fx = await rate(s.currency, l.period); if (fx === null) { nr++; continue }
      const usd = Number(l.amount) * fx
      m(l.period).budget += usd
      typeBudget.set(l.expense_type_id, [...(typeBudget.get(l.expense_type_id) ?? []), { month: l.period, usd }])
    }
    const spentByType = new Map<string, number>()
    for (const it of items) { m(it.month)[it.layer === 'in_approval' ? 'in_approval' : it.layer] += it.usd; spentByType.set(it.type_id, (spentByType.get(it.type_id) ?? 0) + it.usd) }
    for (const [t, parts] of typeBudget) {
      const budget = parts.reduce((a, p) => a + p.usd, 0)
      const left = Math.max(0, budget - (spentByType.get(t) ?? 0))
      if (left > 0 && budget > 0) for (const p of parts) m(p.month).not_requested += left * (p.usd / budget)   // spread over the months it was planned for
    }
    const months = [...acc.values()].filter(x => x.month.startsWith(`${year}-`)).sort((a, b) => a.month.localeCompare(b.month))
      .map(x => ({ ...x, paid: r2(x.paid), committed: r2(x.committed), in_approval: r2(x.in_approval), not_requested: r2(x.not_requested), budget: r2(x.budget), total: r2(x.paid + x.committed + x.in_approval + x.not_requested) }))
    out.push({ set: s, label, months, no_rate: nr })
  }
  return out
}

export async function forecastReport(ctx: FpContext, year: number, eventId?: string | null): Promise<Report | { error: string; code: number }> {
  if (!canBudgetReports(ctx)) return deny
  let q = supabaseAdmin.from('fp_budget_sets').select(SET_COLS)
  if (eventId) q = q.eq('scope', 'event').eq('event_id', eventId)
  const { data } = await q
  // Only budgets in force: office/corporate once the Board approved them, events once the breakdown is submitted.
  const sets = ((data ?? []) as unknown as BudgetSet[]).filter(s => (s.scope === 'event' ? s.status !== 'draft' : s.status === 'approved' && s.year === year))
  const fc = await forecastData(sets, year)
  const cols: Col[] = [{ header: 'Budget', width: 30 }, { header: 'Month', width: 14 }, { header: 'Paid (USD)', width: 16 }, { header: 'Approved, not paid (USD)', width: 24 }, { header: 'In approval (USD)', width: 18 }, { header: 'Budgeted, not yet requested (USD)', width: 30 }, { header: 'Forecast (USD)', width: 18 }, { header: 'Budget (USD)', width: 16 }]
  const rows: ReportRow[] = []; let missing = 0
  for (const f of fc) {
    missing += f.no_rate
    if (!f.months.length) continue
    const t = { paid: 0, committed: 0, in_approval: 0, not_requested: 0, total: 0, budget: 0 }
    for (const x of f.months) {
      rows.push({ kind: 'data', cells: [f.label, `${MONTHS[Number(x.month.slice(5, 7)) - 1]} ${x.month.slice(0, 4)}`, money(x.paid), money(x.committed), money(x.in_approval), money(x.not_requested), money(x.total), money(x.budget)] })
      t.paid += x.paid; t.committed += x.committed; t.in_approval += x.in_approval; t.not_requested += x.not_requested; t.total += x.total; t.budget += x.budget
    }
    rows.push({ kind: 'total', cells: [`${f.label} total`, null, money(t.paid), money(t.committed), money(t.in_approval), money(t.not_requested), money(t.total), money(t.budget)] })
  }
  return { key: 'forecast', title: `Forecast ${year}${eventId && fc[0] ? ` — ${fc[0].label}` : ''}`, subtitle: `Forecast = paid + approved not paid + in approval + budgeted not yet requested · only budgets in force${missing ? ` · ${missing} item(s) without a rate are not counted` : ''}`, columns: cols, rows,
    note: 'Budgeted, not yet requested = the budget for an expense type that nobody has asked to spend yet, spread over the months it was planned for. Spend in a month other than the planned one still counts in the month it happens.' }
}

export { computeSet }
