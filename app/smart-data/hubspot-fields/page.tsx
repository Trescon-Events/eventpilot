'use client'
import { useCallback, useEffect, useState } from 'react'
import { Badge, Button, Card } from '@/app/components/ui'
import PageHeader from '@/app/components/PageHeader'
import { api, Err, field, small, td, th } from '@/app/components/smart-data/kit'

type D = { rows: { key: string; object: string; label: string; property: string | null; rule: string; native: boolean; note?: string }[]; approved: { by: string; at: string } | null; admin: boolean }
export default function HubspotFieldsPage() {
  const [d, setD] = useState<D | null>(null), [err, setErr] = useState(''), [busy, setBusy] = useState(false)
  const load = useCallback(() => api<D>('/api/smart-data/mapping').then(r => r.error ? setErr(r.error) : setD(r)), [])
  useEffect(() => { void load() }, [load])
  async function send(b: Record<string, unknown>) { setErr(''); setBusy(true); const r = await api('/api/smart-data/mapping', b); setBusy(false); if (r.error) setErr(r.error); await load() }
  return (
    <div>
      <PageHeader eyebrow="Smart Data" title="HubSpot fields" description="Where each piece of data goes in HubSpot. HubSpot default fields are shown only and cannot be changed here. Fields are never created from here. Owner, lifecycle stage and consent are never touched." />
      <div style={{ padding: 24, maxWidth: 980, display: 'grid', gap: 14 }}>
        <Err>{err}</Err>{!d && !err && <Card padded>Loading…</Card>}
        {d && <>
          <Card padded color={d.approved ? 'teal' : 'amber'}><div style={{ display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap', fontSize: 13 }}><span style={{ flex: 1 }}>{d.approved ? `Approved on ${d.approved.at.slice(0, 10).split('-').reverse().join('/')}. Any change needs a new approval.` : 'Not approved. Nothing can be sent to HubSpot until a module admin approves this list.'}</span>{!d.approved && d.admin && <Button disabled={busy} onClick={() => void send({ action: 'approve' })}>Approve this list</Button>}</div></Card>
          {['contact', 'company'].map(o => <Card key={o} padded><b style={{ fontSize: 13 }}>{o === 'contact' ? 'Contacts' : 'Companies'}</b><table style={{ width: '100%', borderCollapse: 'collapse', marginTop: 6 }}><thead><tr><th style={th}>Data</th><th style={th}>HubSpot field (internal name)</th><th style={th}>When it is written</th></tr></thead>
            <tbody>{d.rows.filter(r => r.object === o).map(r => <tr key={r.key}><td style={td}>{r.label}</td><td style={td}>{r.native ? <>{r.property} <Badge color="grey">HubSpot default</Badge></> : d.admin ? <input aria-label={r.label} style={{ ...field, width: 220 }} key={r.property} defaultValue={r.property ?? ''} placeholder="Not sent" disabled={busy} onBlur={e => { const v = e.target.value.trim(); if (v !== (r.property ?? '')) void send({ action: 'set', key: r.key, property: v || null }) }} /> : r.property ?? 'Not sent'}{r.note && <div style={small}>{r.note}</div>}</td><td style={{ ...td, color: 'var(--ink3)' }}>{r.rule}</td></tr>)}</tbody></table></Card>)}
        </>}
      </div>
    </div>
  )
}
