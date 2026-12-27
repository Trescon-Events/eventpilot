'use client'
import Link from 'next/link'
import { Card, Badge, Button } from '@/app/components/ui'
import PageHeader from '@/app/components/PageHeader'
import { Fragment, useEffect, useState } from 'react'
import VaultPanel from '../VaultPanel'
import { useLevel } from '@/app/lib/email-senders/useLevel'
import EditForm, { MAILBOX_FIELDS } from '../EditForm'
import { useRegistry } from '@/app/lib/email-senders/useRegistry'
import HistoryCard from '../HistoryCard'
import { AUDIENCE_LABEL, warmupInfo, mailboxStatus, statusColor } from '@/app/lib/email-senders/types'

/* Mailboxes: warmup day, send-ready date and daily limit for each mailbox. Status is advisory only. */
export default function MailboxesPage() {
  const { data, err } = useRegistry()
  const level = useLevel()
  const [vault, setVault] = useState<{ enabled: boolean; entries: { mailbox_id: string }[] } | null>(null)
  const [open, setOpen] = useState<string | null>(null)
  const [adding, setAdding] = useState(false)
  const [newAddr, setNewAddr] = useState('')
  const [newDom, setNewDom] = useState('')
  const call = async (method: string, url: string, body: object): Promise<string | null> => { const r = await fetch(url, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).then(x => x.json()).catch(() => ({ error: 'Failed.' })); if (r.error) return r.error; window.location.reload(); return null }
  const loadVault = () => { fetch('/api/marketing/email-senders/vault').then(r => r.json()).then(d => { if (!d.error) setVault(d) }).catch(() => {}) }
  useEffect(() => { if (level === 'admin') loadVault() }, [level])
  const dom = new Map((data?.domains ?? []).map(d => [d.id, d]))
  return (
    <div style={{ padding: '24px', maxWidth: '1200px' }}>
      <PageHeader eyebrow="Marketing · Email Senders" title="Mailboxes" description="Each mailbox, who it belongs to, and where it is in warmup. Send-ready is the date it is safe to start real campaigns." />
      <div style={{ marginTop: 16 }}>
        <div style={{ marginBottom: 12 }}><Button variant="teal" onClick={() => setAdding(!adding)}>{adding ? 'Cancel' : 'Add a mailbox'}</Button></div>
        {adding && data && <div style={{ marginBottom: 12 }}><Card padded><div style={{ fontWeight: 700, marginBottom: 8 }}>Add a mailbox</div>
          <EditForm fields={MAILBOX_FIELDS} initial={{ audience: 'none', licence_state: 'licensed', warmup_days: 28, lifecycle: 'planned' }} submitLabel="Add mailbox"
            extra={<><label style={{ fontSize: 12, color: 'var(--ink3)' }}>Domain<select style={{ padding: '6px 10px', borderRadius: 6, border: '1px solid var(--border, #d1d5db)', width: '100%' }} value={newDom} onChange={e => setNewDom(e.target.value)}><option value="">Choose…</option>{data.domains.map(d => <option key={d.id} value={d.id}>{d.domain}</option>)}</select></label>
              <label style={{ fontSize: 12, color: 'var(--ink3)' }}>Email address<input style={{ padding: '6px 10px', borderRadius: 6, border: '1px solid var(--border, #d1d5db)', width: '100%' }} placeholder="name@domain.com" value={newAddr} onChange={e => setNewAddr(e.target.value)} /></label></>}
            onSubmit={b => call('POST', '/api/marketing/email-senders/mailboxes', { audience: 'none', licence_state: 'licensed', warmup_days: 28, lifecycle: 'planned', ...b, domain_id: newDom, address: newAddr })} /></Card></div>}
        {err && <Card padded>{err}</Card>}
        {!data && !err && <Card padded>Loading…</Card>}
        {data && (
          <Card padded>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 14 }}>
              <thead><tr style={{ textAlign: 'left', color: 'var(--ink3)' }}>
                {['Mailbox', 'Person', 'Audience', 'Warmup', 'Send-ready', 'Daily limit', 'Status', 'Password'].map(h => <th key={h} style={{ padding: '6px 8px' }}>{h}</th>)}
              </tr></thead>
              <tbody>
                {data.mailboxes.map(m => { const w = warmupInfo(m); const d = dom.get(m.domain_id); const st = mailboxStatus(w.status, data.checks[m.domain_id]?.score, data.blocklists[m.domain_id]?.ok === false); return (
                  <Fragment key={m.id}><tr style={{ borderTop: '1px solid var(--border, #eee)' }}>
                    <td style={{ padding: 8 }}>{d ? <Link href={`/admin/marketing/email-senders/domains/${d.id}`} style={{ fontWeight: 700, color: 'var(--teal)' }}>{m.address}</Link> : m.address}</td>
                    <td style={{ padding: 8 }}>{m.person ?? '—'}</td>
                    <td style={{ padding: 8 }}>{AUDIENCE_LABEL[m.audience]}</td>
                    <td style={{ padding: 8 }}>{m.warmup_tool ?? '—'}{w.day ? ` · day ${w.day}/${m.warmup_days}` : ''}</td>
                    <td style={{ padding: 8 }}>{w.sendReady ?? '—'}</td>
                    <td style={{ padding: 8 }}>{m.daily_limit ?? '—'}</td>
                    <td style={{ padding: 8 }}><Badge color={statusColor(st)}>{st}</Badge></td>
                    <td style={{ padding: 8 }}><button onClick={() => setOpen(open === m.id ? null : m.id)} style={{ color: 'var(--teal)', background: 'none', border: 0, cursor: 'pointer' }}>{vault?.entries.some(x => x.mailbox_id === m.id) ? 'Saved ▾' : 'Manage ▾'}</button></td>
                  </tr>{open === m.id && <tr><td colSpan={8} style={{ padding: '4px 8px 12px', background: 'var(--bg2, #fafafa)' }}>{level === 'admin' && !vault ? 'Loading…' : <div style={{ display: 'grid', gap: 12 }}>{level === 'admin' && vault && <VaultPanel mailboxId={m.id} enabled={vault.enabled} hasEntry={vault.entries.some(x => x.mailbox_id === m.id)} onChange={loadVault} />}<details><summary style={{ cursor: 'pointer', fontSize: 13, color: 'var(--teal)' }}>Edit mailbox details</summary><div style={{ marginTop: 8 }}><EditForm fields={MAILBOX_FIELDS} initial={m as unknown as Record<string, unknown>} submitLabel="Save changes" onSubmit={b => call('PATCH', `/api/marketing/email-senders/mailboxes/${m.id}`, b)} /></div></details><details><summary style={{ cursor: 'pointer', fontSize: 13, color: 'var(--teal)' }}>History</summary><div style={{ marginTop: 8 }}><HistoryCard ids={[m.id]} /></div></details></div>}</td></tr>}</Fragment>) })}
              </tbody>
            </table>
          </Card>)}
      </div>
    </div>
  )
}
