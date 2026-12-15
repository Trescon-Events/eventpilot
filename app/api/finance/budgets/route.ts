// event-dates: project-dates-ok — finance lists events by their Staff Portal project span (a label for picking an event), not to decide which days the event runs
/**
 * /api/finance/budgets — Release 1b budgets (PRD 3.6).
 *
 *   GET ?year=2027   → event budgets (with the Staff Portal total check), and the office / corporate sets for that year
 *   POST {scope:'event', event_id, currency?}              (finance admin, budget owner, or the event's coordinator / finance owner)
 *   POST {scope:'office', office_code, year, currency}     (finance admins)
 *   POST {scope:'corporate', year, currency}               (finance admins)
 *
 * Nothing is deleted; every change is audit-logged. A budget WARNS, it never blocks a request.
 */
import { NextRequest, NextResponse } from 'next/server'
import { supabaseAdmin } from '@/app/lib/supabase'
import { requireFp, can, isUuid } from '@/app/lib/finance-portal/access'
import { logAudit } from '@/app/lib/finance-portal/audit'
import { canViewBudgets, canEditEventBudget, SET_COLS, type BudgetSet } from '@/app/lib/finance-portal/budgets'

export const runtime = 'nodejs'
const CUR = /^[A-Z]{3}$/

export async function GET(req: NextRequest) {
  const a = await requireFp(req)   // everyone signed in may open the list; what it shows is limited below
  if (!a.ok) return a.res
  const ctx = a.ctx
  const viewAll = canViewBudgets(ctx)
  // ?waiting=1 — budgets (any year) waiting for the Board: first approvals and revisions.
  if (new URL(req.url).searchParams.get('waiting') === '1') {
    if (!can.boardAct(ctx)) return NextResponse.json({ waiting: [] })
    const { data: w } = await supabaseAdmin.from('fp_budget_sets').select(SET_COLS).neq('scope', 'event').or('status.eq.awaiting_board,revision_pending.eq.true')
    const { setLabel } = await import('@/app/lib/finance-portal/budgets')
    const rows = ((w ?? []) as unknown as BudgetSet[]).filter(s => s.status === 'awaiting_board' || (!!s.submitted_at && (!s.approved_at || s.submitted_at > s.approved_at)))
    return NextResponse.json({ waiting: await Promise.all(rows.map(async s => ({ id: s.id, label: await setLabel(s), revision: s.status === 'approved', reason: s.revision_reason }))) })
  }
  const yr = Number(new URL(req.url).searchParams.get('year'))
  const year = Number.isInteger(yr) && yr >= 2024 && yr <= 2100 ? yr : new Date().getUTCFullYear()

  const { data: sets } = viewAll ? await supabaseAdmin.from('fp_budget_sets').select(SET_COLS) : await supabaseAdmin.from('fp_budget_sets').select(SET_COLS).eq('scope', 'event')
  const all = (sets ?? []) as unknown as BudgetSet[]
  const lineSums = new Map<string, { amount: number; original: number | null; proposed: number | null }>()
  const { data: lines } = await supabaseAdmin.from('fp_budget_lines').select('set_id, amount, original_amount, proposed_amount')
  for (const l of lines ?? []) {
    const s = lineSums.get(l.set_id) ?? { amount: 0, original: null, proposed: null }
    s.amount += Number(l.amount)
    if (l.original_amount !== null) s.original = (s.original ?? 0) + Number(l.original_amount)
    if (l.proposed_amount !== null) s.proposed = (s.proposed ?? 0) + Number(l.proposed_amount)
    lineSums.set(l.set_id, s)
  }
  const setOut = (s: BudgetSet) => ({ ...s, total: Math.round((lineSums.get(s.id)?.amount ?? 0) * 100) / 100, original_total: lineSums.get(s.id)?.original ?? null, proposed_total: lineSums.get(s.id)?.proposed ?? null })

  // Events that have a Staff Portal budget (newest first), plus every event that already has a breakdown, so none is cut off by the limit.
  const EV_COLS = 'id, name, event_date, end_date, sp_budget, sp_currency, sp_coordinator_staff_id, finance_owner_id'
  type Ev = { id: string; name: string; event_date: string | null; end_date: string | null; sp_budget: number | null; sp_currency: string | null; sp_coordinator_staff_id: string | null; finance_owner_id: string | null }
  const withSet = all.filter(s => s.scope === 'event').map(s => s.event_id as string)
  const evA = ((await supabaseAdmin.from('events').select(EV_COLS).not('sp_budget', 'is', null).order('end_date', { ascending: false, nullsFirst: false }).limit(400)).data ?? []) as unknown as Ev[]
  const evB = (withSet.length ? ((await supabaseAdmin.from('events').select(EV_COLS).in('id', withSet)).data ?? []) : []) as unknown as Ev[]
  const evs = [...new Map([...evA, ...evB].map(e => [e.id, e])).values()]
  const evSet = new Map(all.filter(s => s.scope === 'event').map(s => [s.event_id as string, s]))
  const events = evs.filter(e => (e.sp_budget !== null || evSet.has(e.id)) && (viewAll || e.sp_coordinator_staff_id === ctx.staffId || e.finance_owner_id === ctx.staffId)).map(e => {
    const s = evSet.get(e.id)
    const o = s ? setOut(s) : null
    const diff = s && e.sp_budget !== null && (!e.sp_currency || e.sp_currency === s.currency) ? Math.round(((o?.total ?? 0) - Number(e.sp_budget)) * 100) / 100 : null
    return {
      event_id: e.id, name: e.name, start_date: e.event_date, end_date: e.end_date, sp_budget: e.sp_budget === null ? null : Number(e.sp_budget), sp_currency: e.sp_currency,
      mine: e.sp_coordinator_staff_id === ctx.staffId || e.finance_owner_id === ctx.staffId,
      set: o, mismatch: diff === null ? null : Math.abs(diff) >= 0.5, difference: diff,
    }
  })
  const offices = (await supabaseAdmin.from('fp_offices').select('code, name').eq('active', true).order('name')).data ?? []
  return NextResponse.json({
    year, events,
    office_sets: !viewAll ? [] : all.filter(s => s.scope === 'office' && s.year === year).map(setOut),
    corporate_set: !viewAll ? null : all.filter(s => s.scope === 'corporate' && s.year === year).map(setOut)[0] ?? null,
    offices: viewAll ? offices : [],
    can_create_office: can.financeAdmin(ctx), can_create_event: can.financeAdmin(ctx) || ctx.roles.has('budget_owner'),
  })
}

export async function POST(req: NextRequest) {
  const a = await requireFp(req)   // each scope checks its own permission below
  if (!a.ok) return a.res
  const ctx = a.ctx
  const b = (await req.json().catch(() => null)) as Record<string, unknown> | null
  const scope = b?.scope
  if (scope !== 'event' && scope !== 'office' && scope !== 'corporate') return NextResponse.json({ error: 'scope must be event, office or corporate' }, { status: 400 })
  let currency = typeof b?.currency === 'string' ? b.currency.trim().toUpperCase() : ''
  const row: Record<string, unknown> = { scope, created_by: ctx.staffId, status: 'draft' }
  if (scope === 'event') {
    if (!isUuid(b?.event_id)) return NextResponse.json({ error: 'event_id required' }, { status: 400 })
    if (!(await canEditEventBudget(ctx, b!.event_id as string))) return NextResponse.json({ error: 'Only finance admins, budget owners or the event coordinator can start an event budget' }, { status: 403 })
    const { data: ev } = await supabaseAdmin.from('events').select('id, sp_currency').eq('id', b!.event_id as string).maybeSingle()
    if (!ev) return NextResponse.json({ error: 'Event not found' }, { status: 404 })
    row.event_id = ev.id
    if (!currency) currency = (ev.sp_currency as string | null)?.toUpperCase() ?? 'USD'
  } else {
    if (!can.financeAdmin(ctx)) return NextResponse.json({ error: 'Only finance admins enter office and corporate budgets' }, { status: 403 })
    const year = Number(b?.year)
    if (!Number.isInteger(year) || year < 2024 || year > 2100) return NextResponse.json({ error: 'A year is required' }, { status: 400 })
    row.year = year
    if (scope === 'office') {
      const { data: off } = await supabaseAdmin.from('fp_offices').select('code').eq('code', String(b?.office_code ?? '')).maybeSingle()
      if (!off) return NextResponse.json({ error: 'Unknown office' }, { status: 400 })
      row.office_code = off.code
    }
    if (!currency) currency = 'USD'
  }
  if (!CUR.test(currency)) return NextResponse.json({ error: 'Currency must be a 3-letter code such as USD' }, { status: 400 })
  row.currency = currency
  const { data, error } = await supabaseAdmin.from('fp_budget_sets').insert(row).select(SET_COLS).single()
  if (error) return NextResponse.json({ error: error.code === '23505' ? 'A budget already exists for this' : 'Could not create the budget' }, { status: error.code === '23505' ? 409 : 500 })
  try { await logAudit({ actorId: ctx.staffId, action: 'budget.create', recordType: 'budget_set', recordId: data.id, newValues: row }) }
  catch { return NextResponse.json({ error: 'Created, but the audit log failed. Tell finance.' }, { status: 500 }) }
  return NextResponse.json(data, { status: 201 })
}
