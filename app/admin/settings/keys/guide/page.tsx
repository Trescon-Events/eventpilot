'use client'
import Link from 'next/link'
import PageHeader from '@/app/components/PageHeader'
import { Badge, Card } from '@/app/components/ui'
import { CardHead, dim } from '@/app/components/websites/Attention'
import { Code, Fact, GRID, WRAP } from '@/app/components/keys/parts'
import { KEYS_ROOT, MODE } from '@/app/lib/registry/keys-view'
import type { RotateMode } from '@/app/lib/registry/credentials'

const STEPS: [string, string][] = [
  ['Make the new key', 'On the platform the key belongs to. Don’t delete the old one yet.'],
  ['Put it in its place', 'The Renew steps show where: in EventPilot itself, in Railway, or somewhere else. If the key’s page says “Also change it here”, change it there too. A change in Railway works only after Railway has deployed it.'],
  ['Check that it works', 'Try the part of EventPilot that uses the key.'],
  ['Delete the old key', 'Only now, on the platform.'],
  ['Record it', 'Set the expiry date and finish the Renew steps, so EventPilot can remind you in time.'],
]
/* The order for renewing a key, and what the labels mean. */
export default function KeysGuidePage() {
  return (
    <div style={WRAP}>
      <PageHeader eyebrow="Admin settings · Keys & Credentials" title="How to renew a key" description="Always in this order, so nothing stops working." />
      <div style={GRID}>
        <Card padded>{STEPS.map(([t, d], n) => <div key={t} style={{ display: 'flex', gap: 14, padding: '11px 0', borderTop: n ? '1px solid var(--border-light)' : 'none' }}><span aria-hidden style={{ width: 26, height: 26, borderRadius: 13, flexShrink: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 13, fontWeight: 800, background: 'var(--border-light)', color: 'var(--teal)' }}>{n + 1}</span><div><div style={{ fontWeight: 700, fontSize: 14 }}>{t}</div><div style={dim}>{d}</div></div></div>)}
          <div style={{ paddingTop: 12, borderTop: '1px solid var(--border-light)', fontSize: 13.5 }}>The button “Renew” takes you through these steps. <Link href={`${KEYS_ROOT}/all`} style={{ color: 'var(--teal)', fontWeight: 700 }}>Choose a key →</Link></div>
        </Card>
        <Card padded>
          <CardHead title="What the labels mean" />
          {(Object.keys(MODE) as RotateMode[]).map((m, n) => <div key={m} style={{ display: 'flex', flexWrap: 'wrap', gap: '4px 16px', padding: '9px 0', borderTop: n ? '1px solid var(--border-light)' : 'none', fontSize: 13.5 }}><div style={{ flex: '0 0 230px' }}><Badge color={MODE[m].color}>{MODE[m].label}</Badge></div><div style={{ flex: '1 1 260px', color: 'var(--ink2)' }}>{MODE[m].hint}</div></div>)}
        </Card>
        <Card padded>
          <CardHead title="Reminders" />
          <div style={dim}>EventPilot emails you 15 days and 3 days before a key expires, and again when it has expired. It can only do that when the expiry date is recorded.</div>
        </Card>
        <Card padded>
          <CardHead title="For developers" />
          <Fact first name="A new key in the code">Add it to <Code>app/lib/registry/credentials.ts</Code> in the same change. The automatic check <Code>npm run check:keys</Code> fails when it is missing.</Fact>
          <Fact name="A new paid subscription">Add it to <Code>app/lib/registry/subscriptions.ts</Code>.</Fact>
        </Card>
      </div>
    </div>)
}
