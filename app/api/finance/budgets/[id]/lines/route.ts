/**
 * PUT /api/finance/budgets/[id]/lines { lines: [{ expense_type_id, period: 'YYYY-MM', amount, note? }] }
 *
 * Saves lines of a budget. A line is never deleted: set its amount to 0.
 *  · event set        : the owner edits freely; editing a reviewed breakdown sends it back to "submitted" for finance to look again.
 *  · office/corporate : draft or rejected → edits the figure itself. Already approved by the Board → the edit is saved as a PROPOSED
 *                       revision (the approved figure and the original stay untouched) and waits for "submit revision" then the Board.
 *                       Waiting for the Board → locked.
 */
import { NextRequest, NextResponse } from 'next/server'
import { supabaseAdmin } from '@/app/lib/supabase'
import { requireFp, can, isUuid } from '@/app/lib/finance-portal/access'
import { logAudit } from '@/app/lib/finance-portal/audit'
import { canViewSet, canEditEventBudget, loadSetWithLines } from '@/app/lib/finance-portal/budgets'

export const runtime = 'nodejs'
const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/

export async function PUT(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const a = await requireFp(req)
  if (!a.ok) return a.res
  const { id } = await params
  if (!isUuid(id)) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  const full = await loadSetWithLines(id)
  if (!full) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  const { set, lines } = full
  const ctx = a.ctx
  if (!(await canViewSet(ctx, set))) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  const isEvent = set.scope === 'event'
  if (isEvent ? !(await canEditEventBudget(ctx, set.event_id as string)) : !can.financeAdmin(ctx)) return NextResponse.json({ error: 'You may not change this budget' }, { status: 403 })
  if (!isEvent && set.status === 'awaiting_board') return NextResponse.json({ error: 'This budget is waiting for the Board and cannot be changed now' }, { status: 409 })

  const body = (await req.json().catch(() => null)) as { lines?: { expense_type_id?: unknown; period?: unknown; amount?: unknown; note?: unknown }[] } | null
  const input = body?.lines
  if (!Array.isArray(input) || input.length === 0 || input.length > 600) return NextResponse.json({ error: 'Send between 1 and 600 lines' }, { status: 400 })
  const typeIds = new Set(((await supabaseAdmin.from('fp_expense_types').select('id').eq('active', true)).data ?? []).map(t => t.id))
  const clean: { expense_type_id: string; period: string; amount: number; note: string | null }[] = []
  const seen = new Set<string>()
  for (const l of input) {
    if (!isUuid(l.expense_type_id) || !typeIds.has(l.expense_type_id)) return NextResponse.json({ error: 'Unknown expense type' }, { status: 400 })
    if (typeof l.period !== 'string' || !MONTH.test(l.period.slice(0, 7))) return NextResponse.json({ error: 'Each line needs a month like 2027-03' }, { status: 400 })
    const period = `${l.period.slice(0, 7)}-01`
    if (!isEvent && Number(period.slice(0, 4)) !== set.year) return NextResponse.json({ error: `Months must be in ${set.year}` }, { status: 400 })
    const amount = Number(l.amount)
    if (!Number.isFinite(amount) || amount < 0 || amount > 1e11) return NextResponse.json({ error: 'Amounts must be zero or more' }, { status: 400 })
    const k = `${l.expense_type_id}|${period}`
    if (seen.has(k)) return NextResponse.json({ error: 'The same expense type and month appears twice' }, { status: 400 })
    seen.add(k)
    clean.push({ expense_type_id: l.expense_type_id, period, amount: Math.round(amount * 100) / 100, note: typeof l.note === 'string' && l.note.trim() ? l.note.trim().slice(0, 300) : null })
  }

  const existing = new Map(lines.map(l => [`${l.expense_type_id}|${l.period}`, l]))
  const revision = !isEvent && set.status === 'approved'
  const changes: unknown[] = []
  for (const c of clean) {
    const cur = existing.get(`${c.expense_type_id}|${c.period}`)
    const stamp = { updated_by: ctx.staffId, updated_at: new Date().toISOString() }
    if (!cur) {
      const row = revision ? { amount: 0, original_amount: 0, proposed_amount: c.amount } : { amount: c.amount }
      if (revision && c.amount === 0) continue
      const { error } = await supabaseAdmin.from('fp_budget_lines').insert({ set_id: id, expense_type_id: c.expense_type_id, period: c.period, note: c.note, ...row, ...stamp })
      if (error) return NextResponse.json({ error: 'Could not save the lines' }, { status: 500 })
      changes.push({ type: c.expense_type_id, period: c.period, old: null, new: c.amount, revision })
    } else if (revision) {
      const proposed = c.amount === cur.amount ? null : c.amount
      if (proposed === cur.proposed_amount && c.note === cur.note) continue
      const { error } = await supabaseAdmin.from('fp_budget_lines').update({ proposed_amount: proposed, note: c.note, ...stamp }).eq('id', cur.id)
      if (error) return NextResponse.json({ error: 'Could not save the lines' }, { status: 500 })
      changes.push({ type: c.expense_type_id, period: c.period, old: cur.proposed_amount ?? cur.amount, new: c.amount, revision: true })
    } else {
      if (c.amount === cur.amount && c.note === cur.note) continue
      const { error } = await supabaseAdmin.from('fp_budget_lines').update({ amount: c.amount, note: c.note, ...stamp }).eq('id', cur.id)
      if (error) return NextResponse.json({ error: 'Could not save the lines' }, { status: 500 })
      changes.push({ type: c.expense_type_id, period: c.period, old: cur.amount, new: c.amount })
    }
  }
  if (!changes.length) return NextResponse.json({ ok: true, changed: 0 })

  // Status follows the edit.
  const patch: Record<string, unknown> = { updated_at: new Date().toISOString() }
  if (isEvent && set.status === 'reviewed') { patch.status = 'submitted'; patch.reviewed_by = null; patch.reviewed_at = null }
  if (!isEvent && set.status === 'rejected') patch.status = 'draft'
  if (revision) patch.revision_pending = true
  await supabaseAdmin.from('fp_budget_sets').update(patch).eq('id', id)
  try { await logAudit({ actorId: ctx.staffId, action: revision ? 'budget.revise_lines' : 'budget.edit_lines', recordType: 'budget_set', recordId: id, newValues: { changes } }) }
  catch { return NextResponse.json({ error: 'Saved, but the audit log failed. Tell finance.' }, { status: 500 }) }
  return NextResponse.json({ ok: true, changed: changes.length })
}
