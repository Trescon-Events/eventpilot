'use client'
import PageHeader from '@/app/components/PageHeader'
import { Card } from '@/app/components/ui'
import { Code, GRID, WRAP } from '@/app/components/keys/parts'
import { RETIRED_VARS } from '@/app/lib/registry/credentials'

/* Variables the app no longer reads. */
export default function RetiredPage() {
  return (
    <div style={WRAP}>
      <PageHeader eyebrow="Admin settings · Keys & Credentials" title="Retired names" description="EventPilot no longer uses these. If one is still in Railway, delete it there, but only after the release that stopped using it is live." />
      <div style={GRID}><Card padded>{Object.entries(RETIRED_VARS).map(([name, why], n) => <div key={name} style={{ display: 'flex', flexWrap: 'wrap', gap: '4px 16px', padding: '9px 0', borderTop: n ? '1px solid var(--border-light)' : 'none', fontSize: 13.5, lineHeight: 1.6 }}><div style={{ flex: '0 0 280px' }}><Code>{name}</Code></div><div style={{ flex: '1 1 260px', color: 'var(--ink2)' }}>{why}</div></div>)}</Card></div>
    </div>)
}
