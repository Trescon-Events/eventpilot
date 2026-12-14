'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'
import PageHeader from '@/app/components/PageHeader'
import { api, box } from './settings/ui'
import { fmtMoney, fmtDate } from './requests/shared'

type Bucket = { count: number; usd: number; no_rate: number }
type Cell = string | number | null | { n: number; cur: string }
type Data = {
  today: string
  run: { id: string; run_date: string; to_pay: Bucket; paid: Bucket; by_currency: { currency: string; to_pay: number; paid: number }[] } | null
  waiting: Record<string, Bucket>
  upcoming_weeks: ({ week_start: string } & Bucket)[]
  overdue: Bucket
  renewals: { tool: Cell; date: Cell; amount: Cell; status: Cell }[]
  budget?: { year: number; budget: number; committed: number; paid: number; remaining: number; sets: number; waiting: number } | null
}
const STEPS: [string, string][] = [['awaiting_internal', 'Internal approval'], ['awaiting_finance', 'Finance check'], ['awaiting_board', 'The Board'], ['sent_back', 'Sent back to requesters'], ['on_hold', 'On hold'], ['approved', 'Approved, waiting for a run'], ['in_run', 'In the payment run']]
const money = (c: Cell) => (c && typeof c === 'object' ? fmtMoney(c.n, c.cur) : String(c ?? ''))

const Tile = ({ title, children, href }: { title: string; children: React.ReactNode; href?: string }) => (
  <div style={{ ...box, flex: '1 1 340px', margin: 0 }}>
    <div style={{ display: 'flex', alignItems: 'center', marginBottom: 8 }}><div style={{ fontWeight: 800, fontSize: 13, color: 'var(--ink2)', flex: 1 }}>{title}</div>{href && <Link href={href} style={{ fontSize: 12, color: 'var(--info)' }}>Open</Link>}</div>
    {children}
  </div>
)

/* The Finance Portal home: this week's run, what waits at each step, payments due in the next 4 weeks, renewals in the next 30 days. */
export default function FinanceOverviewPage() {
  const [d, setD] = useState<Data | null>(null)
  const [denied, setDenied] = useState(false)
  // eslint-disable-next-line react-hooks/set-state-in-effect -- fetch on load
  useEffect(() => { api('/api/finance/overview').then(r => { if (r.ok) setD(r.data); else setDenied(true) }) }, [])
  // Staff Portal sync button: only for people the server says may press it (admin, HR, or the sync-only grant).
  const [canSync, setCanSync] = useState(false)
  const [syncMsg, setSyncMsg] = useState('')
  // eslint-disable-next-line react-hooks/set-state-in-effect -- fetch on load
  useEffect(() => { fetch('/api/staff-portal-sync').then(r => r.ok ? r.json() : null).then(j => setCanSync(!!j?.allowed)).catch(() => {}) }, [])
  async function runSync() {
    setSyncMsg('Syncing…')
    const r = await fetch('/api/staff-portal-sync', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })
    const j = await r.json().catch(() => ({}))
    setSyncMsg(r.ok && !j.error ? (j.message ?? 'Sync finished.') : (j.error ?? 'Sync failed'))
  }
  return (
    <div style={{ minHeight: '100vh', background: 'var(--surface)', fontFamily: 'var(--font-manrope), sans-serif' }}>
      <PageHeader eyebrow="Finance Portal" title="Overview" />
      <div style={{ maxWidth: 1150, margin: '0 auto', padding: 24 }}>
        {denied && (
          <div style={{ ...box, fontSize: 14, color: 'var(--ink2)' }}>
            Raise a payment request, or see where yours are, from the menu on the left. <Link href="/finance/requests/new" style={{ color: 'var(--info)', fontWeight: 700 }}>New request</Link> · <Link href="/finance/requests" style={{ color: 'var(--info)', fontWeight: 700 }}>My requests</Link>
          </div>
        )}
        {canSync && (
          <div style={{ ...box, marginBottom: 14, fontSize: 13, color: 'var(--ink2)', display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap' }}>
            <span style={{ flex: 1 }}>Pull the latest people and events from the Staff Portal.</span>
            <button onClick={runSync} style={{ padding: '8px 14px', borderRadius: 8, border: '1px solid var(--border)', background: 'var(--card)', fontWeight: 700, cursor: 'pointer' }}>Sync from Staff Portal</button>
            {syncMsg && <span style={{ width: '100%', color: 'var(--ink3)' }}>{syncMsg}</span>}
          </div>
        )}
        {!d && !denied && <div style={{ color: 'var(--ink3)' }}>Loading…</div>}
        {d && (
          <div style={{ display: 'flex', gap: 14, flexWrap: 'wrap' }}>
            <Tile title="This week's payment run" href={d.run ? `/finance/runs/${d.run.id}` : '/finance/runs'}>
              {!d.run ? <div style={{ color: 'var(--ink3)', fontSize: 13 }}>No run is open yet. It opens on its own when something is Board-approved.</div> : (
                <>
                  <div style={{ fontSize: 12, color: 'var(--ink3)' }}>Wednesday {fmtDate(d.run.run_date)}</div>
                  <div style={{ fontSize: 22, fontWeight: 800, margin: '4px 0' }}>{fmtMoney(d.run.to_pay.usd, 'USD')} <span style={{ fontSize: 12, fontWeight: 600, color: 'var(--ink3)' }}>to pay · {d.run.to_pay.count} item(s)</span></div>
                  <div style={{ fontSize: 13, color: 'var(--ink2)' }}>{fmtMoney(d.run.paid.usd, 'USD')} already paid ({d.run.paid.count})</div>
                  {d.run.by_currency.map(c => <div key={c.currency} style={{ fontSize: 12, color: 'var(--ink3)' }}>{c.currency}: {fmtMoney(c.to_pay, c.currency)} to pay</div>)}
                  {d.run.to_pay.no_rate > 0 && <div style={{ fontSize: 12, color: 'var(--red)' }}>{d.run.to_pay.no_rate} item(s) have no exchange rate yet</div>}
                </>
              )}
            </Tile>
            <Tile title="Waiting at each step" href="/finance/reports">
              {STEPS.map(([k, t]) => <div key={k} style={{ display: 'flex', fontSize: 13, padding: '3px 0' }}><span style={{ flex: 1 }}>{t}</span><strong style={{ width: 34, textAlign: 'right' }}>{d.waiting[k]?.count ?? 0}</strong><span style={{ width: 110, textAlign: 'right', color: 'var(--ink3)' }}>{fmtMoney(d.waiting[k]?.usd ?? 0, 'USD')}</span></div>)}
              {d.overdue.count > 0 && <div style={{ fontSize: 12, color: 'var(--red)', marginTop: 6 }}>{d.overdue.count} not yet paid and past their due date ({fmtMoney(d.overdue.usd, 'USD')})</div>}
            </Tile>
            <Tile title="Due in the next 4 weeks" href="/finance/reports">
              {d.upcoming_weeks.length === 0 && <div style={{ color: 'var(--ink3)', fontSize: 13 }}>Nothing due.</div>}
              {d.upcoming_weeks.map(w => <div key={w.week_start} style={{ display: 'flex', fontSize: 13, padding: '3px 0' }}><span style={{ flex: 1 }}>Week of {fmtDate(w.week_start)}</span><span style={{ width: 70, textAlign: 'right', color: 'var(--ink3)' }}>{w.count} item(s)</span><strong style={{ width: 120, textAlign: 'right' }}>{fmtMoney(w.usd, 'USD')}</strong></div>)}
            </Tile>
            <Tile title={`Office and corporate budgets ${d.budget?.year ?? new Date().getFullYear()}`} href="/finance/budgets">
              {!d.budget ? <div style={{ color: 'var(--ink3)', fontSize: 13 }}>No approved budget for this year yet.</div> : (
                <>
                  <div style={{ fontSize: 22, fontWeight: 800 }}>{fmtMoney(d.budget.budget, 'USD')} <span style={{ fontSize: 12, fontWeight: 600, color: 'var(--ink3)' }}>budget</span></div>
                  <div style={{ fontSize: 13, color: 'var(--ink2)' }}>committed {fmtMoney(d.budget.committed, 'USD')} · paid {fmtMoney(d.budget.paid, 'USD')}</div>
                  <div style={{ fontSize: 13, fontWeight: 700, color: d.budget.remaining < 0 ? 'var(--red)' : 'var(--ink)' }}>remaining {fmtMoney(d.budget.remaining, 'USD')}</div>
                </>
              )}
              {!!d.budget?.waiting && <div style={{ fontSize: 12, color: 'var(--ink3)', marginTop: 4 }}>{d.budget.waiting} budget(s) waiting for the Board</div>}
            </Tile>
            <Tile title="Subscription renewals in the next 30 days" href="/finance/subscriptions">
              {d.renewals.length === 0 && <div style={{ color: 'var(--ink3)', fontSize: 13 }}>No renewals coming up.</div>}
              {d.renewals.map((r, i) => <div key={i} style={{ display: 'flex', fontSize: 13, padding: '3px 0', gap: 8 }}><span style={{ flex: 1 }}>{String(r.tool)}</span><span style={{ color: 'var(--ink3)' }}>{typeof r.date === 'string' ? fmtDate(r.date) : ''}</span><strong>{money(r.amount)}</strong></div>)}
            </Tile>
          </div>
        )}
      </div>
    </div>
  )
}
