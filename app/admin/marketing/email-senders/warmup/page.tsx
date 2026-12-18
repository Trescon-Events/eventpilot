'use client'
import { Card, Badge } from '@/app/components/ui'
import PageHeader from '@/app/components/PageHeader'
import { useRegistry } from '@/app/lib/email-senders/useRegistry'
import { warmupInfo } from '@/app/lib/email-senders/types'

/* Warmup calendar: one row per mailbox, one cell per warmup day. Filled = done, outlined = today, empty = to come. Send-ready is the day after the last cell. */
export default function WarmupPage() {
  const { data, err } = useRegistry()
  const head = <PageHeader eyebrow="Email Senders" title="Warmup calendar" description="Where every mailbox is in its warmup, and the date it becomes safe for real campaigns." />
  if (err) return <div style={{ padding: 24 }}>{head}<Card padded>{err}</Card></div>
  if (!data) return <div style={{ padding: 24 }}>{head}<Card padded>Loading…</Card></div>
  const rows = data.mailboxes.filter(m => m.lifecycle !== 'retired').map(m => ({ m, w: warmupInfo(m) })).sort((a, b) => (a.w.sendReady ?? '9').localeCompare(b.w.sendReady ?? '9'))
  return (
    <div style={{ padding: '24px', maxWidth: '1200px' }}>
      {head}
      <Card padded>
        <div style={{ display: 'grid', gap: 6, marginTop: 4 }}>
          {rows.map(({ m, w }) => (
            <div key={m.id} style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
              <div style={{ width: 250, fontSize: 13, fontWeight: 600 }}>{m.address}</div>
              <div style={{ display: 'flex', gap: 2, flex: 1 }}>
                {Array.from({ length: m.warmup_days }, (_, i) => {
                  const day = i + 1; const done = w.day !== null && (w.status === 'Ready' || day < w.day); const today = w.status === 'Warming' && w.day === day
                  return <div key={i} title={`Day ${day}`} style={{ flex: 1, height: 14, borderRadius: 2, background: done ? 'var(--teal)' : 'var(--bg2)', outline: today ? '2px solid var(--teal)' : 'none' }} />
                })}
              </div>
              <div style={{ width: 150, fontSize: 12, textAlign: 'right' }}>{w.sendReady ? <Badge color={w.status === 'Ready' ? 'teal' : 'amber'}>{w.status === 'Ready' ? 'Ready' : `Ready ${w.sendReady}`}</Badge> : <Badge color="grey">{w.status}</Badge>}</div>
            </div>))}
        </div>
        <div style={{ fontSize: 12, color: 'var(--ink3)', marginTop: 10 }}>The warmup length defaults to 28 days per mailbox. Do not send real campaigns from a mailbox before its ready date.</div>
      </Card>
    </div>
  )
}
