'use client'

import Link from 'next/link'
import { fmtMoney } from '../requests/shared'

export type Box = {
  state: 'ok' | 'no_budget' | 'not_ready' | 'no_rate'; message: string; where: string; set_id: string | null; revised_note: string | null
  rows: { label: string; budget: number | null; committed: number; paid: number; this_request: number; remaining_after: number | null; over_by: number | null }[]
}

/* The budget box on every approval screen (PRD 3.6). It warns, it never blocks. Over budget is shown in red with the amount over. */
export default function BudgetBox({ budget }: { budget: Box | null | undefined }) {
  if (!budget) return null
  const wrap = { border: '1px solid var(--border)', borderRadius: 10, padding: '10px 14px', margin: '12px 0', fontSize: 13, background: 'var(--card)' } as const
  if (budget.state !== 'ok') {
    return (
      <div style={{ ...wrap, color: 'var(--ink3)' }}>
        <strong style={{ color: 'var(--ink2)' }}>Budget:</strong> {budget.message}{' '}
        {budget.set_id && <Link href={`/finance/budgets/${budget.set_id}`} style={{ color: 'var(--info)' }}>Open budget</Link>}
      </div>
    )
  }
  const anyOver = budget.rows.some(r => r.over_by !== null)
  return (
    <div style={{ ...wrap, borderColor: anyOver ? 'var(--red-border)' : 'var(--border)' }}>
      <div style={{ fontWeight: 800, marginBottom: 6 }}>
        Budget {budget.set_id && <Link href={`/finance/budgets/${budget.set_id}`} style={{ color: 'var(--info)', fontWeight: 600, fontSize: 12, marginLeft: 6 }}>open</Link>}
        {anyOver && <span style={{ color: 'var(--red)', marginLeft: 8 }}>OVER BUDGET (a warning only, it does not stop approval)</span>}
      </div>
      {budget.rows.map((r, i) => (
        <div key={i} style={{ padding: '3px 0', color: r.over_by !== null ? 'var(--red)' : 'var(--ink)' }}>
          <strong>{r.label}</strong> budget {fmtMoney(r.budget ?? 0, 'USD')} · committed {fmtMoney(r.committed, 'USD')} · paid {fmtMoney(r.paid, 'USD')} · this request {fmtMoney(r.this_request, 'USD')} →{' '}
          {r.over_by !== null ? <strong>{fmtMoney(r.over_by, 'USD')} OVER budget</strong> : <strong>{fmtMoney(r.remaining_after ?? 0, 'USD')} left after approval</strong>}
        </div>
      ))}
      {budget.revised_note && <div style={{ color: 'var(--ink3)', fontSize: 12, marginTop: 4 }}>{budget.revised_note}</div>}
      <div style={{ color: 'var(--ink3)', fontSize: 11, marginTop: 4 }}>All figures in USD at the monthly rate.</div>
    </div>
  )
}
