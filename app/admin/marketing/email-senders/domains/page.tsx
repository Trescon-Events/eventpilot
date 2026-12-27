'use client'
import { useState } from 'react'
import Link from 'next/link'
import { Card, Badge, Button } from '@/app/components/ui'
import PageHeader from '@/app/components/PageHeader'
import EditForm, { DOMAIN_FIELDS } from '../EditForm'
import { overallScore, scoreColor } from '@/app/lib/email-senders/score'
import { useRegistry } from '@/app/lib/email-senders/useRegistry'
import { KIND_LABEL, AUDIENCE_LABEL, LIFECYCLE_LABEL, dnsColor, type Domain } from '@/app/lib/email-senders/types'

/* Domains: one row per sending domain, filterable by tenant and kind. */
const lifeColor = (l: Domain['lifecycle']) => (l === 'active' ? 'teal' : l === 'warming' ? 'amber' : l === 'retired' ? 'grey' : 'purple') as 'teal' | 'amber' | 'grey' | 'purple'
export default function DomainsPage() {
  const { data, err } = useRegistry()
  const [tenant, setTenant] = useState('all')
  const [kind, setKind] = useState('all')
  const [adding, setAdding] = useState(false)
  const [newDomain, setNewDomain] = useState('')
  const tenants = new Map((data?.tenants ?? []).map(t => [t.id, t.name]))
  const rows = (data?.domains ?? []).filter(d => (tenant === 'all' || (d.tenant_id ?? 'none') === tenant) && (kind === 'all' || d.kind === kind))
  const sel = { padding: '6px 10px', borderRadius: 6, border: '1px solid var(--border, #d1d5db)' } as const
  return (
    <div style={{ padding: '24px', maxWidth: '1200px' }}>
      <PageHeader eyebrow="Marketing · Email Senders" title="Domains" description="Every domain we send mail from, where it is hosted, and what it is used for." />
      <div style={{ display: 'flex', gap: 10, margin: '16px 0' }}>
        <select style={sel} value={tenant} onChange={e => setTenant(e.target.value)}>
          <option value="all">All tenants</option><option value="none">No tenant</option>
          {(data?.tenants ?? []).map(t => <option key={t.id} value={t.id}>{t.name}</option>)}
        </select>
        <select style={sel} value={kind} onChange={e => setKind(e.target.value)}>
          <option value="all">All kinds</option>
          {Object.entries(KIND_LABEL).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
        </select>
      </div>
      <div style={{ marginBottom: 12 }}><Button variant="teal" onClick={() => setAdding(!adding)}>{adding ? 'Cancel' : 'Add a domain'}</Button></div>
      {adding && data && <Card padded><div style={{ fontWeight: 700, marginBottom: 8 }}>Add a domain</div>
        <EditForm fields={DOMAIN_FIELDS(data.tenants)} initial={{ kind: 'outreach', audience: 'none', lifecycle: 'planned' }} submitLabel="Add domain" extra={<label style={{ fontSize: 12, color: 'var(--ink3)' }}>Domain name<input style={{ padding: '6px 10px', borderRadius: 6, border: '1px solid var(--border, #d1d5db)', width: '100%' }} placeholder="example.com" value={newDomain} onChange={e => setNewDomain(e.target.value)} /></label>}
          onSubmit={async b => { const r = await fetch('/api/marketing/email-senders/domains', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ kind: 'outreach', audience: 'none', lifecycle: 'planned', ...b, domain: newDomain }) }).then(x => x.json()).catch(() => ({ error: 'Failed.' })); if (r.error) return r.error; window.location.reload(); return null }} /></Card>}
      {err && <Card padded>{err}</Card>}
      {!data && !err && <Card padded>Loading…</Card>}
      {data && (
        <Card padded>
          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 14 }}>
            <thead><tr style={{ textAlign: 'left', color: 'var(--ink3)' }}>
              {['Domain', 'Kind', 'Audience', 'Tenant', 'DNS host', 'Health', 'DNS', 'Blocklists', 'Status', 'Mailboxes'].map(h => <th key={h} style={{ padding: '6px 8px' }}>{h}</th>)}
            </tr></thead>
            <tbody>
              {rows.map(d => (
                <tr key={d.id} style={{ borderTop: '1px solid var(--border, #eee)' }}>
                  <td style={{ padding: '8px' }}><Link href={`/admin/marketing/email-senders/domains/${d.id}`} style={{ fontWeight: 700, color: 'var(--teal)' }}>{d.domain}</Link></td>
                  <td style={{ padding: '8px' }}>{KIND_LABEL[d.kind]}</td>
                  <td style={{ padding: '8px' }}>{AUDIENCE_LABEL[d.audience]}</td>
                  <td style={{ padding: '8px' }}>{d.tenant_id ? tenants.get(d.tenant_id) : '—'}</td>
                  <td style={{ padding: '8px' }}>{d.dns_host ?? '—'}</td>
                  <td style={{ padding: '8px' }}>{(() => { const o = overallScore(d, data.checks[d.id], data.blocklists[d.id], data.readings[d.id] ?? []); return o.basis === 'no checks yet' ? <span style={{ color: 'var(--ink3)' }}>—</span> : <Badge color={scoreColor(o.score)}>{o.score}</Badge> })()}</td>
                  <td style={{ padding: '8px' }}>{data.checks[d.id] ? <Badge color={dnsColor(data.checks[d.id].score)}>{data.checks[d.id].score}/40</Badge> : <span style={{ color: 'var(--ink3)' }}>not checked</span>}</td>
                  <td style={{ padding: '8px' }}>{(() => { const b = data.blocklists[d.id]; return !b ? <span style={{ color: 'var(--ink3)' }}>not checked</span> : b.ok === false ? <Badge color="red">Listed</Badge> : b.ok ? <Badge color="teal">Clear</Badge> : <Badge color="grey">Unchecked</Badge> })()}</td>
                  <td style={{ padding: '8px' }}><Badge color={lifeColor(d.lifecycle)}>{LIFECYCLE_LABEL[d.lifecycle]}</Badge></td>
                  <td style={{ padding: '8px' }}>{data.mailboxes.filter(m => m.domain_id === d.id).length}</td>
                </tr>))}
              {rows.length === 0 && <tr><td colSpan={10} style={{ padding: 12 }}>No domains match.</td></tr>}
            </tbody>
          </table>
        </Card>)}
    </div>
  )
}
