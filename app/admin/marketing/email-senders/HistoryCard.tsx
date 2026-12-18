'use client'
import { useEffect, useState } from 'react'
import { Card } from '@/app/components/ui'

/* Change history for a set of registry rows (a domain and its mailboxes): who changed what, when and why. */
type E = { id: number; actor_name: string | null; action: string; entity: string; before: Record<string, unknown> | null; after: Record<string, unknown> | null; reason: string | null; created_at: string }
const LABEL: Record<string, string> = { updated: 'edited', created: 'added', link_added: 'assigned to an event', link_ended: 'retired from an event', vault_password_set: 'password saved', vault_password_revealed: 'password revealed', reputation_recorded: 'reputation recorded' }
export default function HistoryCard({ ids, bump }: { ids: string[]; bump?: number }) {
  const [e, setE] = useState<E[] | null>(null)
  const key = ids.join(',')
  useEffect(() => { if (!key) return; fetch(`/api/marketing/email-senders/audit?entity_ids=${key}`).then(r => r.json()).then(d => setE(d.entries ?? [])).catch(() => setE([])) }, [key, bump])
  return (
    <Card padded>
      <div style={{ fontWeight: 700, marginBottom: 6 }}>History</div>
      {!e ? 'Loading…' : e.length === 0 ? <div style={{ color: 'var(--ink3)' }}>No changes recorded yet.</div> : e.map(x => (
        <div key={x.id} style={{ fontSize: 13, padding: '5px 0', borderTop: '1px solid var(--border, #eee)' }}>
          <b>{x.actor_name ?? 'System'}</b> {LABEL[x.action] ?? x.action} <span style={{ color: 'var(--ink3)' }}>· {new Date(x.created_at).toLocaleString()}</span>
          {x.before && x.after && <div style={{ color: 'var(--ink3)' }}>{Object.keys(x.after).map(k => `${k}: ${x.before![k] ?? '—'} → ${x.after![k] ?? '—'}`).join('; ')}</div>}
          {x.reason && <div style={{ color: 'var(--ink3)' }}>Reason: {x.reason}</div>}
        </div>))}
    </Card>)
}
