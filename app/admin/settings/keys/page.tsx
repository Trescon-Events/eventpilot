'use client'
import Link from 'next/link'
import PageHeader from '@/app/components/PageHeader'
import { Card } from '@/app/components/ui'
import { Attention, CardHead, Stats, Tiles, dim, row } from '@/app/components/websites/Attention'
import { useKeys } from '@/app/components/keys/KeysShell'
import { Expires, GRID, NotRead, WRAP } from '@/app/components/keys/parts'
import { CREDENTIALS } from '@/app/lib/registry/credentials'
import { BILLING_WARNINGS, SUBSCRIPTIONS } from '@/app/lib/registry/subscriptions'
import { KEYS_ROOT, attention, byGroup, noDate, upcoming } from '@/app/lib/registry/keys-view'

/* Keys & Credentials, the landing page: what needs a person, the numbers, and the next expiry dates. Every key has its own page. The list itself is code (app/lib/registry/credentials.ts, checked in CI). No secret value is stored or shown here. */
export default function KeysOverview() {
  const { now, loading, failed, dates, usage, owner } = useKeys()
  const next = dates ? upcoming(CREDENTIALS, dates) : [], within = (n: number) => next.filter(c => (new Date(`${dates![c.id].expiresOn}T00:00:00Z`).getTime() - now.getTime()) / 86_400_000 <= n).length
  const none = dates ? CREDENTIALS.filter(c => noDate(c, dates, now)).length : 0
  return (
    <div style={WRAP}>
      <PageHeader eyebrow="Admin settings" title="Keys & Credentials" description="Every key EventPilot depends on: what has to be renewed, when, and who owns the account. Only names, links and dates are shown here, never a key itself." />
      <div style={GRID}>
        {failed && <NotRead owner={owner} />}
        {loading ? <Card padded><div role="status">Loading…</div></Card> : <>
          <Attention items={attention(CREDENTIALS, dates, usage, SUBSCRIPTIONS, BILLING_WARNINGS, now)} clear={dates ? 'All clear. No key has to be renewed soon.' : owner ? 'Nothing to show while the dates can’t be read.' : 'Nothing that you can see here.'} />
          <Stats items={[{ value: CREDENTIALS.length, label: 'Keys and accounts', color: 'teal' }, { value: dates ? within(60) : '–', label: 'Expired or within 60 days', color: 'amber' }, { value: dates ? none : '–', label: 'No expiry date yet', color: 'purple' }, { value: SUBSCRIPTIONS.length, label: 'Paid subscriptions', color: 'indigo' }]} />
          <Card padded>
            <CardHead title="Next to expire" href={`${KEYS_ROOT}/all`} cta="All keys" />
            {next.length === 0 ? <div style={dim}>{dates ? 'No expiry dates are recorded yet.' : owner ? 'The dates could not be read.' : 'Only the Super Admin sees the dates.'}</div> : next.slice(0, 8).map((c, n) => (
              <div key={c.id} style={row(n)}><Link href={`${KEYS_ROOT}/all/${c.id}`} style={{ flex: '1 1 260px', minWidth: 0, fontWeight: 700, color: 'var(--ink)', textDecoration: 'none' }}>{c.platform}</Link><Expires e={dates![c.id]} now={now} known /></div>))}
          </Card>
        </>}
        <Card padded>
          <CardHead title="What the keys are for" />
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(230px, 100%), 1fr))', gap: '0 24px' }}>
            {byGroup(CREDENTIALS).map(g => <Link key={g.group} href={`${KEYS_ROOT}/all?group=${encodeURIComponent(g.group)}`} style={{ display: 'flex', gap: 10, padding: '8px 0', borderTop: '1px solid var(--border-light)', fontSize: 13.5, color: 'var(--ink)', textDecoration: 'none' }}><span style={{ flex: 1 }}>{g.group}</span><span style={{ color: 'var(--ink3)' }}>{g.keys.length}</span></Link>)}
          </div>
        </Card>
        <Tiles items={[{ title: 'How to renew a key', text: 'The right order, so nothing stops working.', href: `${KEYS_ROOT}/guide` }, { title: 'Paid subscriptions', text: 'What we pay for, how often, and with which account.', href: `${KEYS_ROOT}/subscriptions` }]} />
      </div>
    </div>)
}
