'use client'
/* Shared bits for the request screens (tokens only, no raw colours). */
import type { CSSProperties } from 'react'

export const fmtMoney = (n: number, cur: string) => `${new Intl.NumberFormat('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(n)} ${cur}`
export const fmtDate = (d: string | null | undefined) => (d ? new Date(d.length === 10 ? `${d}T00:00:00` : d).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : '')
export const daysSince = (d: string | null | undefined) => (d ? Math.max(0, Math.floor((Date.now() - new Date(d).getTime()) / 86400000)) : 0)

const TONE: Record<string, { bg: string; fg: string; bd: string }> = {
  planned: { bg: 'var(--card-hi)', fg: 'var(--ink3)', bd: 'var(--border)' },
  awaiting_internal: { bg: 'var(--amber-light)', fg: 'var(--amber)', bd: 'var(--amber-border)' },
  awaiting_finance: { bg: 'var(--amber-light)', fg: 'var(--amber)', bd: 'var(--amber-border)' },
  awaiting_board: { bg: 'var(--amber-light)', fg: 'var(--amber)', bd: 'var(--amber-border)' },
  sent_back: { bg: 'var(--red-light)', fg: 'var(--red)', bd: 'var(--red-border)' },
  on_hold: { bg: 'var(--red-light)', fg: 'var(--red)', bd: 'var(--red-border)' },
  rejected: { bg: 'var(--red-light)', fg: 'var(--red)', bd: 'var(--red-border)' },
  cancelled: { bg: 'var(--card-hi)', fg: 'var(--ink3)', bd: 'var(--border)' },
  approved: { bg: 'var(--info-light)', fg: 'var(--info)', bd: 'var(--info)' },
  in_run: { bg: 'var(--info-light)', fg: 'var(--info)', bd: 'var(--info)' },
  paid: { bg: 'var(--teal-light)', fg: 'var(--teal-mid)', bd: 'var(--teal-border)' },
}
export function StatusChip({ status, label }: { status: string; label: string }) {
  const t = TONE[status] ?? TONE.planned
  const s: CSSProperties = { background: t.bg, color: t.fg, border: `1px solid ${t.bd}`, borderRadius: 999, padding: '2px 10px', fontSize: 11, fontWeight: 800, whiteSpace: 'nowrap' }
  return <span style={s}>{label}</span>
}

export type Req = {
  id: string; ref: string; kind: string; status: string; status_label: string; stage: string; payment_kind: string; urgent: boolean; urgent_reason: string | null
  description: string; amount: number; currency: string; due_date: string; amount_usd: number | null; rate_exact: boolean | null
  cost_kind: string; event_id: string | null; event_name: string | null; office_code: string | null; finance_office: string | null
  type_id: string; type_name: string | null; group_name: string | null; vendor_id: string | null; vendor_name: string | null; subscription_id: string | null; subscription_name: string | null; payee_name: string | null
  requested_by: string; requester_name: string | null; waiting_on_name: string | null; waiting_since: string | null; commitment_id: string | null; cancelled_reason: string | null; created_at: string
}
export const whereOf = (r: Req, offices: Record<string, string> = {}) => r.cost_kind === 'event' ? r.event_name ?? 'Event' : r.cost_kind === 'office' ? (offices[r.office_code ?? ''] ?? r.office_code ?? 'Office') : 'Corporate'
