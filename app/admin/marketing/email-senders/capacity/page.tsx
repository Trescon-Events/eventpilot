'use client'
import { useState } from 'react'
import { Card, Badge } from '@/app/components/ui'
import PageHeader from '@/app/components/PageHeader'
import { useRegistry } from '@/app/lib/email-senders/useRegistry'
import { capacityByWeek } from '@/app/lib/email-senders/planning'

/* Capacity planner: how many emails a day we can safely send, by week, once mailboxes finish warmup. Enter the volume you plan to send to see whether it fits. The numbers here are for planning; nothing is saved or enforced. */
const inp = { padding: '6px 10px', borderRadius: 6, border: '1px solid var(--border, #d1d5db)', width: 90 } as const
export default function CapacityPage() {
  const { data, err } = useRegistry()
  const [safe, setSafe] = useState(30); const [planC, setPlanC] = useState(0); const [planD, setPlanD] = useState(0)
  const head = <PageHeader eyebrow="Marketing · Email Senders" title="Capacity planner" description="How much we can safely send each day, week by week, as mailboxes finish warming up." />
  if (err) return <div style={{ padding: 24 }}>{head}<Card padded>{err}</Card></div>
  if (!data) return <div style={{ padding: 24 }}>{head}<Card padded>Loading…</Card></div>
  const rows = capacityByWeek(data.mailboxes, safe)
  const fit = (cap: number, plan: number) => plan === 0 ? <span style={{ color: 'var(--ink3)' }}>—</span> : plan <= cap ? <Badge color="teal">Fits</Badge> : <Badge color="red">Over by {plan - cap}</Badge>
  return (
    <div style={{ padding: '24px', maxWidth: '1000px' }}>
      {head}
      <div style={{ display: 'grid', gap: 12, marginTop: 16 }}>
        <Card padded>
          <div style={{ display: 'flex', gap: 16, flexWrap: 'wrap', alignItems: 'center' }}>
            <label>Safe emails per mailbox per day <input type="number" min={1} style={inp} value={safe} onChange={e => setSafe(Math.max(1, +e.target.value || 1))} /></label>
            <label>Planned a day, commercial <input type="number" min={0} style={inp} value={planC} onChange={e => setPlanC(Math.max(0, +e.target.value || 0))} /></label>
            <label>Planned a day, delegates <input type="number" min={0} style={inp} value={planD} onChange={e => setPlanD(Math.max(0, +e.target.value || 0))} /></label>
          </div>
          <div style={{ fontSize: 12, color: 'var(--ink3)', marginTop: 6 }}>Default 30 a day per mailbox is a cautious cold-outreach figure; raise it only after a few weeks of good results. Capped by each mailbox&apos;s daily limit (100).</div>
        </Card>
        <Card padded>
          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 14 }}>
            <thead><tr style={{ textAlign: 'left', color: 'var(--ink3)' }}><th style={{ padding: 6 }}>Week of</th><th>Commercial capacity</th><th>Plan</th><th>Delegates capacity</th><th>Plan</th></tr></thead>
            <tbody>{rows.map(r => (
              <tr key={r.weekStart} style={{ borderTop: '1px solid var(--border, #eee)' }}>
                <td style={{ padding: 6 }}>{r.weekStart}</td><td><b>{r.commercial}</b> a day</td><td>{fit(r.commercial, planC)}</td><td><b>{r.delegates}</b> a day</td><td>{fit(r.delegates, planD)}</td>
              </tr>))}</tbody>
          </table>
          <div style={{ fontSize: 12, color: 'var(--ink3)', marginTop: 8 }}>Capacity counts only mailboxes whose 28-day warmup has finished by that week. Before then it is zero on purpose.</div>
        </Card>
      </div>
    </div>
  )
}
