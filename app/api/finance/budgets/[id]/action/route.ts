/**
 * POST /api/finance/budgets/[id]/action { action, reason? }
 *
 *  Event breakdown : submit (owner) · review (finance) · send_back (finance, reason)
 *  Office/corporate: submit (finance admin) · submit_revision (finance admin, reason) · withdraw_revision (finance admin)
 *                    · approve (Board) · reject (Board, reason)
 * The Board approves an office/corporate budget once a year; any revision goes to the Board again. The original approved figure
 * is kept on every line (original_amount).
 */
import { NextRequest, NextResponse } from 'next/server'
import { supabaseAdmin } from '@/app/lib/supabase'
import { requireFp, can, isUuid } from '@/app/lib/finance-portal/access'
import { logAudit } from '@/app/lib/finance-portal/audit'
import { canViewSet, canEditEventBudget, computeSet, loadSetWithLines } from '@/app/lib/finance-portal/budgets'
import { boardMembers, roleHolders, financePool } from '@/app/lib/finance-portal/notifications'
import { notifyStaff } from '@/app/lib/notify'

export const runtime = 'nodejs'

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const a = await requireFp(req)
  if (!a.ok) return a.res
  const { id } = await params
  if (!isUuid(id)) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  const full = await loadSetWithLines(id)
  if (!full) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  const { set, lines } = full
  const ctx = a.ctx
  if (!(await canViewSet(ctx, set))) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  const b = (await req.json().catch(() => null)) as { action?: string; reason?: string } | null
  const action = b?.action
  const reason = typeof b?.reason === 'string' ? b.reason.trim().slice(0, 1000) : ''
  const now = new Date().toISOString()
  const link = `/finance/budgets/${id}`
  const isEvent = set.scope === 'event'
  const numbers = await computeSet(set, lines)
  const label = numbers.label
  const bad = (m: string, s = 409) => NextResponse.json({ error: m }, { status: s })
  const deny = () => bad('You may not do that', 403)
  const hasMoney = lines.some(l => l.amount > 0 || (l.proposed_amount ?? 0) > 0)
  const move = async (patch: Record<string, unknown>, from: string) => {
    const { data } = await supabaseAdmin.from('fp_budget_sets').update({ ...patch, updated_at: now }).eq('id', id).eq('status', from).select('id')
    return !!data?.length
  }
  const audit = async (act: string, extra: Record<string, unknown> = {}) => { await logAudit({ actorId: ctx.staffId, action: act, recordType: 'budget_set', recordId: id, newValues: { label, reason: reason || undefined, ...extra } }) }

  try {
    if (isEvent) {
      if (action === 'submit') {
        if (!(await canEditEventBudget(ctx, set.event_id as string))) return deny()
        if (set.status !== 'draft') return bad('Already submitted')
        if (!hasMoney) return bad('Add at least one line with an amount first', 400)
        if (!(await move({ status: 'submitted', submitted_by: ctx.staffId, submitted_at: now }, 'draft'))) return bad('Someone else changed it. Reload.')
        await audit('budget.submit', { breakdown_total: numbers.staff_portal?.breakdown_total, staff_portal_total: numbers.staff_portal?.total, matches: numbers.staff_portal?.matches })
        const sp = numbers.staff_portal
        const { data: ev } = await supabaseAdmin.from('events').select('sp_coordinator_staff_id').eq('id', set.event_id as string).maybeSingle()
        const warn = sp && sp.matches === false ? ` WARNING: ${sp.note}` : ''
        await notifyStaff((await financePool(null)).filter(x => x !== ctx.staffId), { type: 'finance', title: `Budget breakdown submitted: ${label}`, body: `Please review it.${warn}`, link })
        if (sp?.matches === false && ev?.sp_coordinator_staff_id && ev.sp_coordinator_staff_id !== ctx.staffId) await notifyStaff([ev.sp_coordinator_staff_id], { type: 'finance', title: `The budget breakdown does not match the Staff Portal: ${label}`, body: sp.note, link })
        return NextResponse.json({ ok: true })
      }
      if (action === 'review' || action === 'send_back') {
        if (!can.anyReviewer(ctx)) return deny()
        if (set.status !== 'submitted') return bad('Only a submitted breakdown can be reviewed')
        if (action === 'send_back' && !reason) return bad('Say what needs fixing', 400)
        const ok = action === 'review'
          ? await move({ status: 'reviewed', reviewed_by: ctx.staffId, reviewed_at: now }, 'submitted')
          : await move({ status: 'draft', reviewed_by: null, reviewed_at: null }, 'submitted')
        if (!ok) return bad('Someone else changed it. Reload.')
        await audit(action === 'review' ? 'budget.review' : 'budget.send_back')
        if (action === 'send_back') {
          const { data: ev } = await supabaseAdmin.from('events').select('sp_coordinator_staff_id, finance_owner_id').eq('id', set.event_id as string).maybeSingle()
          await notifyStaff([set.submitted_by, ev?.sp_coordinator_staff_id, ev?.finance_owner_id].filter((x): x is string => !!x && x !== ctx.staffId), { type: 'finance', title: `Budget breakdown sent back: ${label}`, body: reason, link })
        }
        return NextResponse.json({ ok: true })
      }
      return bad('Unknown action', 400)
    }

    // Office / corporate
    if (action === 'submit' || action === 'submit_revision' || action === 'withdraw_revision') {
      if (!can.financeAdmin(ctx)) return deny()
      if (action === 'submit') {
        if (set.status !== 'draft' && set.status !== 'rejected') return bad('Only a draft can be sent to the Board')
        if (!hasMoney) return bad('Add at least one line with an amount first', 400)
        if (!(await move({ status: 'awaiting_board', submitted_by: ctx.staffId, submitted_at: now }, set.status))) return bad('Someone else changed it. Reload.')
        await audit('budget.submit')
        await notifyStaff((await boardMembers()).filter(x => x !== ctx.staffId), { type: 'finance', title: `Budget for the Board: ${label}`, body: `${numbers.totals.budget === 0 ? 'Please approve the yearly budget.' : 'Please approve the yearly budget.'}`, link })
        return NextResponse.json({ ok: true })
      }
      if (set.status !== 'approved') return bad('Only an approved budget can be revised')
      const proposals = lines.filter(l => l.proposed_amount !== null)
      if (!proposals.length) return bad('There are no changes to send', 400)
      if (action === 'submit_revision') {
        if (!reason) return bad('Say why the budget is being revised', 400)
        await supabaseAdmin.from('fp_budget_sets').update({ revision_pending: true, revision_reason: reason, submitted_by: ctx.staffId, submitted_at: now, updated_at: now }).eq('id', id)
        await audit('budget.submit_revision', { lines: proposals.length })
        await notifyStaff((await boardMembers()).filter(x => x !== ctx.staffId), { type: 'finance', title: `Budget revision for the Board: ${label}`, body: reason, link })
        return NextResponse.json({ ok: true })
      }
      for (const l of proposals) await supabaseAdmin.from('fp_budget_lines').update({ proposed_amount: null, updated_at: now }).eq('id', l.id)
      await supabaseAdmin.from('fp_budget_sets').update({ revision_pending: false, revision_reason: null, updated_at: now }).eq('id', id)
      await audit('budget.withdraw_revision')
      return NextResponse.json({ ok: true })
    }
    if (action === 'approve' || action === 'reject') {
      if (!can.boardAct(ctx)) return deny()
      const first = set.status === 'awaiting_board'
      const revision = set.status === 'approved' && set.revision_pending && !!set.submitted_at && (!set.approved_at || set.submitted_at > set.approved_at)
      if (!first && !revision) return bad('Nothing is waiting for the Board here')
      if (action === 'reject' && !reason) return bad('Say why it is rejected', 400)
      if (action === 'approve') {
        if (first) {
          if (!(await move({ status: 'approved', approved_by: ctx.staffId, approved_at: now, revision_pending: false }, 'awaiting_board'))) return bad('Someone else changed it. Reload.')
          for (const l of lines) await supabaseAdmin.from('fp_budget_lines').update({ original_amount: l.amount, updated_at: now }).eq('id', l.id)
          await audit('budget.approve')
        } else {
          const proposals = lines.filter(l => l.proposed_amount !== null)
          for (const l of proposals) await supabaseAdmin.from('fp_budget_lines').update({ original_amount: l.original_amount ?? l.amount, amount: l.proposed_amount, proposed_amount: null, updated_at: now }).eq('id', l.id)
          await supabaseAdmin.from('fp_budget_sets').update({ revision_pending: false, approved_by: ctx.staffId, approved_at: now, updated_at: now }).eq('id', id)
          await audit('budget.approve_revision', { lines: proposals.map(l => ({ type: l.expense_type_id, period: l.period, from: l.amount, to: l.proposed_amount })) })
        }
      } else if (first) {
        if (!(await move({ status: 'rejected' }, 'awaiting_board'))) return bad('Someone else changed it. Reload.')
        await audit('budget.reject')
      } else {
        for (const l of lines.filter(x => x.proposed_amount !== null)) await supabaseAdmin.from('fp_budget_lines').update({ proposed_amount: null, updated_at: now }).eq('id', l.id)
        await supabaseAdmin.from('fp_budget_sets').update({ revision_pending: false, updated_at: now }).eq('id', id)
        await audit('budget.reject_revision')
      }
      const admins = (await roleHolders(['finance_admin'])).filter(x => x !== ctx.staffId)
      await notifyStaff([...admins, set.submitted_by].filter((x): x is string => !!x && x !== ctx.staffId), { type: 'finance', title: `Budget ${action === 'approve' ? 'approved' : 'rejected'} by the Board: ${label}`, body: reason || (revision ? 'The revision' : 'The yearly budget') + (action === 'approve' ? ' is now in force.' : ' was not approved.'), link })
      return NextResponse.json({ ok: true })
    }
    return bad('Unknown action', 400)
  } catch {
    return NextResponse.json({ error: 'The change was made, but the audit log or a notification failed. Tell finance.' }, { status: 500 })
  }
}
