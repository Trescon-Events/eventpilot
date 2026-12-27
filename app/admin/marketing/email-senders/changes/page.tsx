'use client'
import { useEffect, useState } from 'react'
import { Card, Badge, Button } from '@/app/components/ui'
import PageHeader from '@/app/components/PageHeader'
import { useLevel } from '@/app/lib/email-senders/useLevel'
import { useRegistry } from '@/app/lib/email-senders/useRegistry'
import type { Change } from '@/app/lib/email-senders/changes'

/* Changes: propose a DNS or Microsoft-setting change; a DIFFERENT admin approves it; then an admin makes it by hand and marks it done (DNS records are re-checked automatically). Nothing here writes to the DNS host or Microsoft. */
const inp = { padding: '6px 10px', borderRadius: 6, border: '1px solid var(--border, #d1d5db)', width: '100%' } as const
const STATUS: Record<string, { label: string; color: 'amber' | 'teal' | 'red' | 'grey' | 'purple' }> = { pending: { label: 'Waiting for approval', color: 'amber' }, approved: { label: 'Approved: make the change', color: 'purple' }, rejected: { label: 'Rejected', color: 'red' }, done: { label: 'Done', color: 'teal' }, cancelled: { label: 'Withdrawn', color: 'grey' } }
export default function ChangesPage() {
  const { data: reg } = useRegistry()
  const level = useLevel()
  const [d, setD] = useState<{ changes: Change[]; names: Record<string, string> } | null>(null); const [err, setErr] = useState('')
  const [me, setMe] = useState('')
  const [f, setF] = useState({ kind: 'dns_record', domain_id: '', title: '', reason: '', type: 'TXT', name: '', value: '', text: '' }); const [msg, setMsg] = useState('')
  const [notes, setNotes] = useState<Record<string, string>>({})
  const load = () => fetch('/api/marketing/email-senders/changes').then(r => r.json()).then(x => x.error ? setErr(x.error) : setD(x)).catch(() => setErr('Could not load.'))
  useEffect(() => { load(); fetch('/api/me').then(r => r.json()).then(x => setMe(x?.id ?? x?.staff?.id ?? x?.sid ?? '')).catch(() => {}) }, [])
  const call = async (url: string, body: object) => { const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).then(x => x.json()).catch(() => ({ error: 'Failed.' })); setMsg(r.error ?? (r.verified === true ? 'Marked done. The record was found in public DNS.' : r.verified === false ? 'Marked done, but the record was NOT found in public DNS yet (it can take a few minutes).' : '')); load(); return r }
  const propose = async () => {
    const details = f.kind === 'dns_record' ? { type: f.type, name: f.name, value: f.value } : { text: f.text }
    const r = await call('/api/marketing/email-senders/changes', { kind: f.kind, domain_id: f.domain_id || undefined, title: f.title, reason: f.reason, details })
    if (!r.error) setF({ ...f, title: '', reason: '', name: '', value: '', text: '' })
  }
  const head = <PageHeader eyebrow="Marketing · Email Senders" title="Changes" description="Every change to a sending domain or Microsoft setting is proposed here and approved by a different admin before anyone makes it. Whoever proposes a change can never approve it." />
  if (err) return <div style={{ padding: 24 }}>{head}<Card padded>{err}</Card></div>
  if (!d) return <div style={{ padding: 24 }}>{head}<Card padded>Loading…</Card></div>
  return (
    <div style={{ padding: '24px', maxWidth: '1000px' }}>
      {head}
      <div style={{ display: 'grid', gap: 12, marginTop: 16 }}>
        <Card padded>
          <div style={{ fontWeight: 700, marginBottom: 8 }}>Propose a change</div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 8 }}>
            <label style={{ fontSize: 12 }}>Kind<select style={inp} value={f.kind} onChange={e => setF({ ...f, kind: e.target.value })}><option value="dns_record">DNS record</option><option value="microsoft_setting">Microsoft setting</option><option value="other">Other</option></select></label>
            <label style={{ fontSize: 12 }}>Domain<select style={inp} value={f.domain_id} onChange={e => setF({ ...f, domain_id: e.target.value })}><option value="">—</option>{reg?.domains.map(x => <option key={x.id} value={x.id}>{x.domain}</option>)}</select></label>
            <label style={{ fontSize: 12 }}>Title<input style={inp} value={f.title} onChange={e => setF({ ...f, title: e.target.value })} placeholder="e.g. Move wais-insights.com to DMARC p=reject" /></label>
            {f.kind === 'dns_record' ? <>
              <label style={{ fontSize: 12 }}>Record type<select style={inp} value={f.type} onChange={e => setF({ ...f, type: e.target.value })}><option>TXT</option><option>CNAME</option><option>MX</option></select></label>
              <label style={{ fontSize: 12 }}>Name<input style={inp} value={f.name} onChange={e => setF({ ...f, name: e.target.value })} placeholder="_dmarc  (or @ for the domain itself)" /></label>
              <label style={{ fontSize: 12 }}>Value<input style={inp} value={f.value} onChange={e => setF({ ...f, value: e.target.value })} placeholder="v=DMARC1; p=reject;" /></label></>
              : <label style={{ fontSize: 12, gridColumn: '1 / -1' }}>What exactly should change<input style={inp} value={f.text} onChange={e => setF({ ...f, text: e.target.value })} placeholder="e.g. Raise the outbound external limit from 30 to 50 an hour" /></label>}
          </div>
          <div style={{ display: 'flex', gap: 8, marginTop: 8 }}><input style={{ ...inp, flex: 1 }} placeholder="Why is this needed?" value={f.reason} onChange={e => setF({ ...f, reason: e.target.value })} /><Button variant="teal" onClick={propose}>Propose</Button></div>
        </Card>
        {msg && <Card padded>{msg}</Card>}
        {d.changes.length === 0 && <Card padded>No change requests yet.</Card>}
        {d.changes.map(c => { const st = STATUS[c.status]; const mine = c.proposed_by === me; const dom = reg?.domains.find(x => x.id === c.domain_id); return (
          <Card padded key={c.id}>
            <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}><Badge color={st.color}>{st.label}</Badge><b>{c.title}</b>{dom && <span style={{ color: 'var(--ink3)' }}>{dom.domain}</span>}<span style={{ flex: 1 }} /><span style={{ fontSize: 12, color: 'var(--ink3)' }}>proposed by {d.names[c.proposed_by] ?? 'someone'} · {new Date(c.proposed_at).toLocaleDateString()}</span></div>
            <div style={{ fontSize: 13, marginTop: 4 }}>{c.kind === 'dns_record' ? <code>{c.details.type} {c.details.name} → {c.details.value}</code> : c.details.text}</div>
            <div style={{ fontSize: 13, color: 'var(--ink3)' }}>Why: {c.reason}</div>
            {c.decided_by && <div style={{ fontSize: 13, color: 'var(--ink3)' }}>{c.status === 'rejected' ? 'Rejected' : 'Approved'} by {d.names[c.decided_by]}{c.decision_note ? `: ${c.decision_note}` : ''}</div>}
            {c.status === 'done' && <div style={{ fontSize: 13, color: 'var(--ink3)' }}>Done by {d.names[c.done_by ?? '']}{c.verified === true ? ' · verified in public DNS' : c.verified === false ? ' · NOT found in public DNS' : ''}</div>}
            {c.status === 'pending' && <div style={{ display: 'flex', gap: 8, marginTop: 8 }}>
              {mine ? <><span style={{ fontSize: 13, color: 'var(--ink3)', flex: 1 }}>Waiting for another admin to approve. You cannot approve your own request.</span><Button variant="ghost" onClick={() => call(`/api/marketing/email-senders/changes/${c.id}/cancel`, {})}>Withdraw</Button></>
                : level !== 'admin' ? <span style={{ fontSize: 13, color: 'var(--ink3)' }}>Waiting for an Email Senders admin to approve.</span>
                : <><input style={{ ...inp, flex: 1 }} placeholder="Note (required if rejecting)" value={notes[c.id] ?? ''} onChange={e => setNotes({ ...notes, [c.id]: e.target.value })} /><Button variant="teal" onClick={() => call(`/api/marketing/email-senders/changes/${c.id}/decide`, { approve: true, note: notes[c.id] })}>Approve</Button><Button variant="red" onClick={() => call(`/api/marketing/email-senders/changes/${c.id}/decide`, { approve: false, note: notes[c.id] })}>Reject</Button></>}
            </div>}
            {c.status === 'approved' && level === 'admin' && <div style={{ display: 'flex', gap: 8, marginTop: 8 }}><input style={{ ...inp, flex: 1 }} placeholder="Note (optional): where you made the change" value={notes[c.id] ?? ''} onChange={e => setNotes({ ...notes, [c.id]: e.target.value })} /><Button variant="teal" onClick={() => call(`/api/marketing/email-senders/changes/${c.id}/done`, { note: notes[c.id] })}>I made the change</Button></div>}
          </Card>) })}
      </div>
    </div>
  )
}
