'use client'
import { useState } from 'react'
import { Card, Badge, Button } from '@/app/components/ui'
import type { Registry } from '@/app/lib/email-senders/useRegistry'
import { ROLE_LABEL, warmupInfo, dnsColor, type SenderLink, type EventLite, type LinkRole } from '@/app/lib/email-senders/types'

const sel = { padding: '6px 10px', borderRadius: 6, border: '1px solid var(--border, #d1d5db)', minWidth: 0 } as const

export function senderOf(l: SenderLink, reg: Registry) {
  if (l.domain_id) { const d = reg.domains.find(x => x.id === l.domain_id); return { label: d?.domain ?? 'domain', domainId: d?.id, mailbox: false } }
  const m = reg.mailboxes.find(x => x.id === l.mailbox_id); return { label: m?.address ?? 'mailbox', domainId: m?.domain_id, mailbox: true, m }
}
/* Advisory readiness of one link: mailbox -> warmup status; domain -> DNS health. Never blocks anything. */
export function readiness(l: SenderLink, reg: Registry): { text: string; color: 'teal' | 'amber' | 'red' | 'grey' } {
  const s = senderOf(l, reg)
  const dns = s.domainId ? reg.checks[s.domainId] : undefined
  if (s.mailbox && s.m) {
    const w = warmupInfo(s.m)
    const bl = s.domainId ? reg.blocklists[s.domainId] : undefined
    if (w.status !== 'Retired' && w.status !== 'Not started' && bl?.ok === false) return { text: 'Blocked: its domain is on a blocklist', color: 'red' }
    if (w.status === 'Ready') return { text: dns && dns.score < 28 ? 'Ready, but DNS needs fixing' : 'Ready', color: dns && dns.score < 28 ? 'amber' : 'teal' }
    return { text: w.status === 'Warming' ? `Warming, day ${w.day}/${s.m.warmup_days}, ready ${w.sendReady}` : w.status, color: 'amber' }
  }
  return dns ? { text: `DNS ${dns.score}/40`, color: dnsColor(dns.score) } : { text: 'DNS not checked yet', color: 'grey' }
}

export function LinkRow({ l, reg, evName, onEnd }: { l: SenderLink; reg: Registry; evName?: string; onEnd: (id: string, reason: string) => Promise<string | null> }) {
  const [open, setOpen] = useState(false); const [reason, setReason] = useState(''); const [err, setErr] = useState('')
  const r = readiness(l, reg)
  return (
    <div style={{ borderTop: '1px solid var(--border, #eee)', padding: '8px 0' }}>
      <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
        {evName && <b>{evName}</b>}<span style={{ fontWeight: 600 }}>{senderOf(l, reg).label}</span>
        <Badge color="purple">{ROLE_LABEL[l.role]}</Badge><Badge color={r.color}>{r.text}</Badge>
        <div style={{ flex: 1 }} /><Button variant="ghost" onClick={() => setOpen(!open)}>End</Button>
      </div>
      {l.reason && <div style={{ fontSize: 12, color: 'var(--ink3)', marginTop: 2 }}>Assigned because: {l.reason}</div>}
      {open && <div style={{ display: 'flex', gap: 8, marginTop: 6 }}>
        <input style={{ ...sel, flex: 1 }} placeholder="Why is this sender being retired from the event?" value={reason} onChange={e => setReason(e.target.value)} />
        <Button variant="teal" onClick={async () => { const e = await onEnd(l.id, reason); if (e) setErr(e) }}>Confirm end</Button>
      </div>}
      {err && <div style={{ color: 'crimson', fontSize: 12 }}>{err}</div>}
    </div>)
}

/* Assign a sender to an event. Pass `eventId` to fix the event (event page) or `sender` to fix the sender (domain page). */
export function AssignCard({ reg, events, eventId, sender, onAdd }: { reg: Registry; events: EventLite[]; eventId?: string; sender?: { domainId?: string; mailboxId?: string }; onAdd: (b: object) => Promise<string | null> }) {
  const [ev, setEv] = useState(eventId ?? ''); const [snd, setSnd] = useState(''); const [role, setRole] = useState<LinkRole>('closely'); const [reason, setReason] = useState(''); const [err, setErr] = useState(''); const [ok, setOk] = useState(false)
  const [evQ, setEvQ] = useState(''); const [sndQ, setSndQ] = useState('')
  const q = (t: string, f: string) => !f.trim() || t.toLowerCase().includes(f.trim().toLowerCase())
  const pick = sender ? (sender.domainId ? `d:${sender.domainId}` : `m:${sender.mailboxId}`) : snd
  async function go() {
    setErr(''); setOk(false)
    const [k, id] = pick.split(':')
    if (!ev || !id) { setErr('Choose an event and a sender.'); return }
    const e = await onAdd({ event_id: ev, domain_id: k === 'd' ? id : undefined, mailbox_id: k === 'm' ? id : undefined, role, reason })
    if (e) setErr(e); else { setOk(true); setReason('') }
  }
  return (
    <Card padded>
      <div style={{ fontWeight: 700, marginBottom: 8 }}>Assign a sender to an event</div>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        {!eventId && <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
          <input style={sel} placeholder="Search events…" aria-label="Search events" value={evQ} onChange={e => setEvQ(e.target.value)} />
          <select style={sel} value={ev} onChange={e => setEv(e.target.value)} size={evQ.trim() ? Math.min(8, Math.max(2, events.filter(x => q(x.name, evQ)).length + 1)) : undefined}><option value="">Event…</option>{events.filter(e => ['planning', 'active', 'on_hold'].includes(e.status) && (q(e.name, evQ) || e.id === ev)).map(e => <option key={e.id} value={e.id}>{e.name}</option>)}</select>
        </div>}
        {!sender && <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
          <input style={sel} placeholder="Search domains or mailboxes…" aria-label="Search senders" value={sndQ} onChange={e => setSndQ(e.target.value)} />
          <select style={sel} value={snd} onChange={e => setSnd(e.target.value)} size={sndQ.trim() ? 8 : undefined}><option value="">Sender…</option>
            <optgroup label="Domains">{reg.domains.filter(d => q(d.domain, sndQ) || `d:${d.id}` === snd).map(d => <option key={d.id} value={`d:${d.id}`}>{d.domain}</option>)}</optgroup>
            <optgroup label="Mailboxes">{reg.mailboxes.filter(m => q(m.address, sndQ) || `m:${m.id}` === snd).map(m => <option key={m.id} value={`m:${m.id}`}>{m.address}</option>)}</optgroup></select>
        </div>}
        <select style={sel} value={role} onChange={e => setRole(e.target.value as LinkRole)}>{Object.entries(ROLE_LABEL).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
        <input style={{ ...sel, flex: 1, minWidth: 220 }} placeholder="Reason (logged)" value={reason} onChange={e => setReason(e.target.value)} />
        <Button variant="teal" onClick={go}>Assign</Button>
      </div>
      {err && <div style={{ color: 'crimson', fontSize: 13, marginTop: 6 }}>{err}</div>}{ok && <div style={{ color: 'var(--teal)', fontSize: 13, marginTop: 6 }}>Assigned and logged.</div>}
    </Card>)
}
