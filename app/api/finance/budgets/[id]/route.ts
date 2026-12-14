/** GET /api/finance/budgets/[id] — one budget set with its lines, the four numbers per line, and what this person may do. */
import { NextRequest, NextResponse } from 'next/server'
import { supabaseAdmin } from '@/app/lib/supabase'
import { requireFp, can, isUuid } from '@/app/lib/finance-portal/access'
import { canViewSet, canEditEventBudget, computeSet, loadSetWithLines } from '@/app/lib/finance-portal/budgets'

export const runtime = 'nodejs'

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const a = await requireFp(req)
  if (!a.ok) return a.res
  const { id } = await params
  if (!isUuid(id)) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  const full = await loadSetWithLines(id)
  if (!full) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  const { set, lines } = full
  const ctx = a.ctx
  if (!(await canViewSet(ctx, set))) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  const numbers = await computeSet(set, lines)
  const { data: types } = await supabaseAdmin.from('fp_expense_types').select('id, name, group_code, active, group:group_code(name)').eq('active', true).order('sort_order')
  const isEvent = set.scope === 'event'
  const waitingForBoard = set.status === 'awaiting_board' || (set.status === 'approved' && set.revision_pending && !!set.submitted_at && (!set.approved_at || set.submitted_at > set.approved_at))
  const editEvent = isEvent ? await canEditEventBudget(ctx, set.event_id as string) : false
  return NextResponse.json({
    ...numbers,
    lines,
    expense_types: (types ?? []).map(t => ({ id: t.id, name: t.name, group_code: t.group_code, group_name: (Array.isArray(t.group) ? t.group[0]?.name : (t.group as { name: string } | null)?.name) ?? t.group_code })),
    waiting_for_board: waitingForBoard,
    can: {
      edit: isEvent ? editEvent : can.financeAdmin(ctx) && set.status !== 'awaiting_board',
      submit: isEvent ? editEvent && set.status === 'draft' : can.financeAdmin(ctx) && (set.status === 'draft' || set.status === 'rejected'),
      submit_revision: !isEvent && can.financeAdmin(ctx) && set.status === 'approved',
      review: isEvent && can.anyReviewer(ctx) && set.status === 'submitted',
      board: !isEvent && can.boardAct(ctx) && waitingForBoard,
    },
  })
}
