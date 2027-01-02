'use client'
import PageHeader from '@/app/components/PageHeader'
import { Badge, Button, Card } from '@/app/components/ui'
import { CardHead } from '@/app/components/websites/Attention'
import { Fact, GRID, WRAP, say } from '@/app/components/keys/parts'
import { BILLING_WARNINGS, SUBSCRIPTIONS } from '@/app/lib/registry/subscriptions'

/* What EventPilot pays for. The list is code: app/lib/registry/subscriptions.ts. 'confirm' there = not yet read from the billing page. */
export default function SubscriptionsPage() {
  return (
    <div style={WRAP}>
      <PageHeader eyebrow="Admin settings · Keys & Credentials" title="Paid subscriptions" description="What we pay for, how often, and with which account. When a subscription ends, parts of EventPilot stop working." />
      <div style={GRID}>
        {BILLING_WARNINGS.length > 0 && <Card padded color="amber"><CardHead title="Please check" />{BILLING_WARNINGS.map(w => <div key={w} style={{ fontSize: 13.5, lineHeight: 1.6 }}>{w}</div>)}</Card>}
        {SUBSCRIPTIONS.map(s => (
          <Card key={s.id} padded>
            <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center', marginBottom: 4 }}><div style={{ flex: '1 1 220px', fontWeight: 800, fontSize: 15 }}>{s.platform}</div><Badge color={s.status === 'active' ? 'teal' : 'amber'}>{s.status === 'active' ? 'Active' : 'Needs checking'}</Badge><Button variant="ghost" href={s.billingUrl} target="_blank" rel="noopener noreferrer">Open billing ↗</Button></div>
            <Fact first name="Plan">{say(s.plan)}</Fact>
            <Fact name="Cost">{say(s.cost)}</Fact>
            <Fact name="Billed">{say(s.frequency)}</Fact>
            <Fact name="Renews">{say(s.renews)}</Fact>
            <Fact name="Paid with">{say(s.payWith)}</Fact>
            <Fact name="Account">{say(s.login)}</Fact>
            {s.note && <Fact name="Note">{s.note}</Fact>}
          </Card>))}
      </div>
    </div>)
}
