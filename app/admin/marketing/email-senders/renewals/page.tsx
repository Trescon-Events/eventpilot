'use client'
import { useState } from 'react'
import Link from 'next/link'
import { Card, Badge } from '@/app/components/ui'
import PageHeader from '@/app/components/PageHeader'
import GodaddyPanel from '../GodaddyPanel'
import { useLevel } from '@/app/lib/email-senders/useLevel'
import { useRegistry } from '@/app/lib/email-senders/useRegistry'
import { useLinks } from '@/app/lib/email-senders/useLinks'

/* Domain renewals: every domain's renewal date, auto-renew status and whether anything uses it, so none lapses by accident and none is renewed for nothing. */
export default function RenewalsPage() {
  const { data, err } = useRegistry(); const L = useLinks(); const level = useLevel(); const [today] = useState(() => Date.now())
  const head = <PageHeader eyebrow="Email Senders" title="Domain renewals" description="When each domain expires, whether it renews itself, and whether anything uses it. Unused domains are flagged so we do not keep paying for them." />
  if (err) return <div style={{ padding: 24 }}>{head}<Card padded>{err}</Card></div>
  if (!data || !L.data) return <div style={{ padding: 24 }}>{head}<Card padded>Loading…</Card></div>
  const used = new Set<string>([...data.mailboxes.map(m => m.domain_id), ...L.data.links.filter(l => l.domain_id).map(l => l.domain_id as string)])
  const rows = data.domains.filter(d => d.lifecycle !== 'retired').map(d => {
    const days = d.expiry_date ? Math.floor((new Date(d.expiry_date + 'T00:00:00Z').getTime() - today) / 86_400_000) : null
    const inUse = used.has(d.id) || d.kind === 'main_event' || d.kind === 'transactional'
    return { d, days, inUse }
  }).sort((a, b) => (a.days ?? 99999) - (b.days ?? 99999))
  const unused = rows.filter(r => !r.inUse).length, noDate = rows.filter(r => r.days === null).length, off = rows.filter(r => r.d.auto_renew === false).length
  return (
    <div style={{ padding: '24px', maxWidth: '1100px' }}>
      {head}
      <div style={{ display: 'grid', gap: 12, marginTop: 16 }}>
        {level === 'admin' && <GodaddyPanel onDone={() => window.location.reload()} />}
        <Card padded>
          <div style={{ fontSize: 13, marginBottom: 8 }}>{rows.length} domains · <b>{unused}</b> not used by any mailbox or event · <b>{off}</b> with auto-renew off · <b>{noDate}</b> with no renewal date known</div>
          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
            <thead><tr style={{ textAlign: 'left', color: 'var(--ink3)' }}>{['Domain', 'Registrar', 'Expires', 'Auto-renew', 'Used by'].map(h => <th key={h} style={{ padding: 8 }}>{h}</th>)}</tr></thead>
            <tbody>{rows.map(({ d, days, inUse }) => (
              <tr key={d.id} style={{ borderTop: '1px solid var(--border, #eee)' }}>
                <td style={{ padding: 8 }}><Link href={`/admin/marketing/email-senders/domains/${d.id}`} style={{ fontWeight: 700, color: 'var(--teal)' }}>{d.domain}</Link></td>
                <td style={{ padding: 8 }}>{d.registrar ?? '—'}</td>
                <td style={{ padding: 8 }}>{d.expiry_date ? <>{d.expiry_date} <Badge color={days! <= 7 ? 'red' : days! <= 30 ? 'amber' : 'grey'}>{days! < 0 ? 'expired' : `${days} days`}</Badge></> : <Badge color="grey">unknown</Badge>}</td>
                <td style={{ padding: 8 }}>{d.auto_renew === null ? <Badge color="grey">unknown</Badge> : d.auto_renew ? <Badge color="teal">on</Badge> : <Badge color="amber">off</Badge>}</td>
                <td style={{ padding: 8 }}>{inUse ? (d.kind === 'main_event' ? 'Event website' : d.kind === 'transactional' ? 'System email' : 'Mailboxes / events') : <Badge color="amber">Nothing: consider letting it lapse</Badge>}</td>
              </tr>))}</tbody>
          </table>
        </Card>
      </div>
    </div>
  )
}
