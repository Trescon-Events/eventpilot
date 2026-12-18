'use client'
import Link from 'next/link'
import { Card, Badge } from '@/app/components/ui'
import PageHeader from '@/app/components/PageHeader'
import { Fragment, useEffect, useState } from 'react'
import VaultPanel from '../VaultPanel'
import { useRegistry } from '@/app/lib/email-senders/useRegistry'
import { AUDIENCE_LABEL, warmupInfo } from '@/app/lib/email-senders/types'

/* Mailboxes: warmup day, send-ready date and daily limit for each mailbox. Status is advisory only. */
export default function MailboxesPage() {
  const { data, err } = useRegistry()
  const [vault, setVault] = useState<{ enabled: boolean; entries: { mailbox_id: string }[] } | null>(null)
  const [open, setOpen] = useState<string | null>(null)
  const loadVault = () => { fetch('/api/marketing/email-senders/vault').then(r => r.json()).then(d => { if (!d.error) setVault(d) }).catch(() => {}) }
  useEffect(() => { loadVault() }, [])
  const dom = new Map((data?.domains ?? []).map(d => [d.id, d]))
  return (
    <div style={{ padding: '24px', maxWidth: '1200px' }}>
      <PageHeader eyebrow="Email Senders" title="Mailboxes" description="Each mailbox, who it belongs to, and where it is in warmup. Send-ready is the date it is safe to start real campaigns." />
      <div style={{ marginTop: 16 }}>
        {err && <Card padded>{err}</Card>}
        {!data && !err && <Card padded>Loading…</Card>}
        {data && (
          <Card padded>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 14 }}>
              <thead><tr style={{ textAlign: 'left', color: 'var(--ink3)' }}>
                {['Mailbox', 'Person', 'Audience', 'Warmup', 'Send-ready', 'Daily limit', 'Status', 'Password'].map(h => <th key={h} style={{ padding: '6px 8px' }}>{h}</th>)}
              </tr></thead>
              <tbody>
                {data.mailboxes.map(m => { const w = warmupInfo(m); const d = dom.get(m.domain_id); return (
                  <Fragment key={m.id}><tr style={{ borderTop: '1px solid var(--border, #eee)' }}>
                    <td style={{ padding: 8 }}>{d ? <Link href={`/admin/marketing/email-senders/domains/${d.id}`} style={{ fontWeight: 700, color: 'var(--teal)' }}>{m.address}</Link> : m.address}</td>
                    <td style={{ padding: 8 }}>{m.person ?? '—'}</td>
                    <td style={{ padding: 8 }}>{AUDIENCE_LABEL[m.audience]}</td>
                    <td style={{ padding: 8 }}>{m.warmup_tool ?? '—'}{w.day ? ` · day ${w.day}/${m.warmup_days}` : ''}</td>
                    <td style={{ padding: 8 }}>{w.sendReady ?? '—'}</td>
                    <td style={{ padding: 8 }}>{m.daily_limit ?? '—'}</td>
                    <td style={{ padding: 8 }}><Badge color={w.status === 'Ready' ? 'teal' : w.status === 'Warming' ? 'amber' : 'grey'}>{w.status}</Badge></td>
                    <td style={{ padding: 8 }}><button onClick={() => setOpen(open === m.id ? null : m.id)} style={{ color: 'var(--teal)', background: 'none', border: 0, cursor: 'pointer' }}>{vault?.entries.some(x => x.mailbox_id === m.id) ? 'Saved ▾' : 'Manage ▾'}</button></td>
                  </tr>{open === m.id && <tr><td colSpan={8} style={{ padding: '4px 8px 12px', background: 'var(--bg2, #fafafa)' }}>{vault ? <VaultPanel mailboxId={m.id} enabled={vault.enabled} hasEntry={vault.entries.some(x => x.mailbox_id === m.id)} onChange={loadVault} /> : 'Loading…'}</td></tr>}</Fragment>) })}
              </tbody>
            </table>
          </Card>)}
      </div>
    </div>
  )
}
