'use client'
import { Card, Badge } from '@/app/components/ui'
import PageHeader from '@/app/components/PageHeader'
import { useRegistry } from '@/app/lib/email-senders/useRegistry'

/* Microsoft 365 licences per tenant: bought, in use (mailboxes holding one), spare. Spare licences are paid for and unused. */
export default function LicencesPage() {
  const { data, err } = useRegistry()
  const head = <PageHeader eyebrow="Marketing · Email Senders" title="Licences" description="Microsoft 365 licences we pay for: how many are in use, which mailbox holds each, and how many are spare." />
  if (err) return <div style={{ padding: 24 }}>{head}<Card padded>{err}</Card></div>
  if (!data) return <div style={{ padding: 24 }}>{head}<Card padded>Loading…</Card></div>
  const domTenant = new Map(data.domains.map(d => [d.id, d.tenant_id]))
  return (
    <div style={{ padding: '24px', maxWidth: '1000px' }}>
      {head}
      <div style={{ display: 'grid', gap: 12, marginTop: 16 }}>
        {data.tenants.map(t => {
          const boxes = data.mailboxes.filter(m => domTenant.get(m.domain_id) === t.id && m.lifecycle !== 'retired')
          const held = boxes.filter(m => m.licence_state === 'licensed')
          const total = t.licences_total
          const spare = total === null ? null : Math.max(0, total - held.length)
          return (
            <Card key={t.id} padded>
              <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
                <div style={{ fontWeight: 700, fontSize: 16 }}>{t.name}</div>
                {total === null ? <Badge color="grey">licence count not recorded</Badge> : <><Badge color="teal">{held.length} in use</Badge><Badge color={spare ? 'amber' : 'grey'}>{spare} spare</Badge><Badge color="grey">{total} bought</Badge></>}
              </div>
              {spare ? <div style={{ fontSize: 13, color: 'var(--ink3)', marginTop: 6 }}>{spare} licence{spare > 1 ? 's are' : ' is'} paid for but not held by any mailbox. Either create mailboxes for them or reduce the licence count at the next renewal.</div> : null}
              {boxes.length > 0 && <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13, marginTop: 10 }}>
                <thead><tr style={{ textAlign: 'left', color: 'var(--ink3)' }}>{['Mailbox', 'Person', 'Licence'].map(h => <th key={h} style={{ padding: 6 }}>{h}</th>)}</tr></thead>
                <tbody>{boxes.map(m => <tr key={m.id} style={{ borderTop: '1px solid var(--border, #eee)' }}><td style={{ padding: 6 }}>{m.address}</td><td style={{ padding: 6 }}>{m.person ?? '—'}</td><td style={{ padding: 6 }}><Badge color={m.licence_state === 'licensed' ? 'teal' : m.licence_state === 'shared' ? 'amber' : 'grey'}>{m.licence_state === 'licensed' ? 'Licensed' : m.licence_state === 'shared' ? 'Shared mailbox (no licence)' : 'None'}</Badge></td></tr>)}</tbody>
              </table>}
            </Card>)
        })}
      </div>
    </div>
  )
}
