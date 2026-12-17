'use client'
import { use } from 'react'
import { Card, Badge } from '@/app/components/ui'
import PageHeader from '@/app/components/PageHeader'
import { useRegistry } from '@/app/lib/email-senders/useRegistry'
import { KIND_LABEL, AUDIENCE_LABEL, LIFECYCLE_LABEL, warmupInfo } from '@/app/lib/email-senders/types'

/* One domain: where it lives, what it is for, its mailboxes. DNS records, health, events and history tabs arrive with the next slices. */
export default function DomainDetail({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params)
  const { data, err } = useRegistry()
  const d = data?.domains.find(x => x.id === id)
  const tenant = data?.tenants.find(t => t.id === d?.tenant_id)
  const boxes = (data?.mailboxes ?? []).filter(m => m.domain_id === id)
  const row = (k: string, v: React.ReactNode) => <div style={{ display: 'flex', gap: 12, padding: '6px 0', borderTop: '1px solid var(--border, #eee)' }}><div style={{ width: 160, color: 'var(--ink3)' }}>{k}</div><div>{v ?? '—'}</div></div>
  return (
    <div style={{ padding: '24px', maxWidth: '900px' }}>
      <PageHeader eyebrow="Email Senders" title={d?.domain ?? 'Domain'} description={d?.purpose ?? ''} backHref="/admin/marketing/email-senders/domains" backLabel="All domains" />
      <div style={{ display: 'grid', gap: 12, marginTop: 16 }}>
        {err && <Card padded>{err}</Card>}
        {!data && !err && <Card padded>Loading…</Card>}
        {data && !d && <Card padded>Domain not found.</Card>}
        {d && (<>
          <Card padded>
            {row('Kind', KIND_LABEL[d.kind])}{row('Audience', AUDIENCE_LABEL[d.audience])}{row('Status', <Badge color="teal">{LIFECYCLE_LABEL[d.lifecycle]}</Badge>)}
            {row('Tenant', tenant?.name)}{row('Registrar', d.registrar)}{row('DNS host', d.dns_host)}{row('DNS edited by', d.dns_editor === 'difc' ? 'DIFC' : d.dns_editor === 'us' ? 'Us' : d.dns_editor)}
            {row('Expiry', d.expiry_date)}{row('Notes', d.notes)}
          </Card>
          <Card padded>
            <div style={{ fontWeight: 700, marginBottom: 6 }}>Mailboxes ({boxes.length})</div>
            {boxes.length === 0 && <div style={{ color: 'var(--ink3)' }}>No mailboxes on this domain.</div>}
            {boxes.map(m => { const w = warmupInfo(m); return (
              <div key={m.id} style={{ display: 'flex', gap: 12, padding: '6px 0', borderTop: '1px solid var(--border, #eee)', alignItems: 'center' }}>
                <div style={{ flex: 1, fontWeight: 600 }}>{m.address}</div><div style={{ color: 'var(--ink3)' }}>{m.person}</div>
                <Badge color={w.status === 'Ready' ? 'teal' : 'amber'}>{w.status}{w.day ? ` · day ${w.day}/${m.warmup_days}` : ''}</Badge>
              </div>) })}
          </Card>
          <Card padded><div style={{ color: 'var(--ink3)', fontSize: 13 }}>Health checks (SPF, DKIM, DMARC, MX, blocklists), events served and change history will appear here in the next slices.</div></Card>
        </>)}
      </div>
    </div>
  )
}
