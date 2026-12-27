'use client'
import { useEffect, useState } from 'react'
import Link from 'next/link'
import { Card, Badge } from '@/app/components/ui'
import PageHeader from '@/app/components/PageHeader'
import { useRegistry } from '@/app/lib/email-senders/useRegistry'

/* Alerts: every open problem with what happened, why it matters and what to do, in plain words. Resolved automatically when the next check passes. */
type A = { id: string; entity_id: string | null; severity: 'info' | 'warning' | 'critical'; title: string; what_happened: string | null; why_it_matters: string | null; fix_steps: string | null; opened_at: string; resolved_at: string | null }
export default function AlertsPage() {
  const { data: reg } = useRegistry()
  const [d, setD] = useState<{ open: A[]; resolved: A[] } | null>(null); const [err, setErr] = useState('')
  useEffect(() => { fetch('/api/marketing/email-senders/alerts').then(r => r.json()).then(x => x.error ? setErr(x.error) : setD(x)).catch(() => setErr('Could not load.')) }, [])
  const head = <PageHeader eyebrow="Marketing · Email Senders" title="Alerts" description="Problems with a domain or mailbox, with what to do about each. They close by themselves once the next check passes." />
  if (err) return <div style={{ padding: 24 }}>{head}<Card padded>{err}</Card></div>
  if (!d) return <div style={{ padding: 24 }}>{head}<Card padded>Loading…</Card></div>
  const card = (a: A, done?: boolean) => (
    <Card padded key={a.id} color={!done && a.severity === 'critical' ? 'red' : undefined}>
      <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
        <Badge color={done ? 'grey' : a.severity === 'critical' ? 'red' : 'amber'}>{done ? 'Resolved' : a.severity === 'critical' ? 'Urgent' : 'Warning'}</Badge>
        <b>{a.title}</b>
        {a.entity_id && reg?.domains.some(x => x.id === a.entity_id) && <Link href={`/admin/marketing/email-senders/domains/${a.entity_id}`} style={{ color: 'var(--teal)', fontSize: 13 }}>Open domain →</Link>}
        <span style={{ flex: 1 }} /><span style={{ fontSize: 12, color: 'var(--ink3)' }}>{done ? `closed ${new Date(a.resolved_at!).toLocaleDateString()}` : `since ${new Date(a.opened_at).toLocaleDateString()}`}</span>
      </div>
      {!done && <div style={{ fontSize: 13, display: 'grid', gap: 4, marginTop: 6 }}>
        {a.what_happened && <div><b>What happened:</b> {a.what_happened}</div>}{a.why_it_matters && <div><b>Why it matters:</b> {a.why_it_matters}</div>}{a.fix_steps && <div><b>What to do:</b> {a.fix_steps}</div>}
      </div>}
    </Card>)
  return (
    <div style={{ padding: '24px', maxWidth: '1000px' }}>
      {head}
      <div style={{ display: 'grid', gap: 12, marginTop: 16 }}>
        {d.open.length === 0 ? <Card padded>No open problems. Checks run daily at 03:00 UTC.</Card> : d.open.map(a => card(a))}
        {d.resolved.length > 0 && <><div style={{ fontWeight: 700, marginTop: 8 }}>Recently resolved</div>{d.resolved.map(a => card(a, true))}</>}
      </div>
    </div>
  )
}
