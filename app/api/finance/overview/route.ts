/** GET /api/finance/overview — the dashboard numbers: this week's run, what waits at each step, payments due in 4 weeks, renewals in 30 days. Finance admins, viewers, reviewers, the Board and Madhu; scoped to what the person may see. */
import { NextRequest, NextResponse } from 'next/server'
import { requireFp, can } from '@/app/lib/finance-portal/access'
import { overviewData } from '@/app/lib/finance-portal/reports'
import { supabaseAdmin } from '@/app/lib/supabase'
import { computeSet, loadSetWithLines, SET_COLS, type BudgetSet } from '@/app/lib/finance-portal/budgets'

export const runtime = 'nodejs'

export async function GET(req: NextRequest) {
  const a = await requireFp(req, can.overview)
  if (!a.ok) return a.res
  try {
    const data = await overviewData(a.ctx)
    // Budget tile: this year's approved corporate and office budgets, summed (USD).
    const year = new Date().getUTCFullYear()
    const { data: sets } = await supabaseAdmin.from('fp_budget_sets').select(SET_COLS).neq('scope', 'event').eq('year', year).eq('status', 'approved')
    let budget: { year: number; budget: number; committed: number; paid: number; remaining: number; sets: number; waiting: number } | null = null
    const { count } = await supabaseAdmin.from('fp_budget_sets').select('id', { count: 'exact', head: true }).or('status.eq.awaiting_board,revision_pending.eq.true')
    if (sets?.length) {
      const t = { budget: 0, committed: 0, paid: 0 }
      for (const s of sets as unknown as BudgetSet[]) { const f = await loadSetWithLines(s.id); if (!f) continue; const n = await computeSet(s, f.lines); t.budget += n.totals.budget; t.committed += n.totals.committed; t.paid += n.totals.paid }
      budget = { year, ...t, remaining: Math.round((t.budget - t.committed - t.paid) * 100) / 100, sets: sets.length, waiting: count ?? 0 }
    }
    return NextResponse.json({ ...data, budget })
  } catch (e) { console.error(e); return NextResponse.json({ error: 'Could not load' }, { status: 500 }) }
}
