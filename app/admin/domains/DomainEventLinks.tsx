'use client'
import { useState } from 'react'
import { Card, Button } from '@/app/components/ui'
import { ROLE_LABEL, type EventLite, type SenderLink } from '@/app/lib/email-senders/types'

/* The events one domain is assigned to: shows each by name, and lets a person change it (an edition changes every year: 2026 today, 2027 next) or end it.
   Changing ends the old link and creates the new one with the same role in one step; both are logged, the old link is kept as history. */
const sel = { padding: '6px 10px', borderRadius: 6, border: '1px solid var(--border, #d1d5db)' } as const
export default function DomainEventLinks({ domainId, links, events, onAdd, onEnd }: { domainId: string; links: SenderLink[]; events: EventLite[]; onAdd: (b: object) => Promise<string | null>; onEnd: (id: string, reason: string) => Promise<string | null> }) {
  const mine = links.filter(l => l.domain_id === domainId && l.status === 'active')
  const [editing, setEditing] = useState<string | null>(null); const [target, setTarget] = useState(''); const [q, setQ] = useState(''); const [reason, setReason] = useState('New edition'); const [err, setErr] = useState(''); const [busy, setBusy] = useState(false)
  const ev = (id: string) => events.find(e => e.id === id)
  const label = (e?: EventLite) => e ? `${e.name}${e.start ? ` · ${new Date(e.start).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}` : ''}` : 'Unknown event'
  const choices = events.filter(e => ['planning', 'active', 'on_hold'].includes(e.status) && (!q.trim() || e.name.toLowerCase().includes(q.trim().toLowerCase())))
  async function change(l: SenderLink) {
    if (!target || !reason.trim()) { setErr('Choose the new event and give a reason.'); return }
    setBusy(true); setErr('')
    const e1 = await onAdd({ event_id: target, domain_id: domainId, role: l.role, reason: reason.trim() })      // add first so a failure never leaves the domain unlinked
    if (e1) { setBusy(false); setErr(e1); return }
    const e2 = await onEnd(l.id, `Replaced by ${ev(target)?.name ?? 'another event'}: ${reason.trim()}`)
    setBusy(false); if (e2) setErr(e2); else { setEditing(null); setTarget(''); setQ('') }
  }
  async function end(l: SenderLink) { setBusy(true); setErr(''); const e = await onEnd(l.id, reason.trim() || 'Event no longer served by this domain'); setBusy(false); if (e) setErr(e) }
  if (!mine.length) return null
  return (
    <div style={{ display: 'grid', gap: 8, marginTop: 6 }}>
      {mine.map(l => (
        <Card key={l.id} padded>
          <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
            <div><b>{label(ev(l.event_id))}</b><div style={{ fontSize: 12, color: 'var(--ink3)' }}>{ROLE_LABEL[l.role]} · since {new Date(l.created_at).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}</div></div>
            <div style={{ flex: 1 }} />
            <Button variant="ghost" onClick={() => { setEditing(editing === l.id ? null : l.id); setErr('') }}>{editing === l.id ? 'Cancel' : 'Change event'}</Button>
            <Button variant="ghost" disabled={busy} onClick={() => end(l)}>End link</Button>
          </div>
          {editing === l.id && <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 8 }}>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
              <input style={sel} placeholder="Search events…" value={q} onChange={e => setQ(e.target.value)} />
              <select style={sel} value={target} onChange={e => setTarget(e.target.value)} size={q.trim() ? Math.min(8, Math.max(2, choices.length + 1)) : undefined}><option value="">New event…</option>{choices.filter(e => e.id !== l.event_id).map(e => <option key={e.id} value={e.id}>{label(e)}</option>)}</select>
            </div>
            <input style={{ ...sel, flex: 1, minWidth: 200 }} placeholder="Reason (logged)" value={reason} onChange={e => setReason(e.target.value)} />
            <Button variant="teal" disabled={busy || !target} onClick={() => change(l)}>{busy ? 'Saving…' : 'Switch'}</Button>
          </div>}
        </Card>))}
      {err && <div style={{ color: 'crimson', fontSize: 12 }}>{err}</div>}
    </div>)
}
