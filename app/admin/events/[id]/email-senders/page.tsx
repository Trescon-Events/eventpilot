'use client'
import { use } from 'react'
import Link from 'next/link'
import { Card, Badge } from '@/app/components/ui'
import PageHeader from '@/app/components/PageHeader'
import { useRegistry } from '@/app/lib/email-senders/useRegistry'
import { useLinks } from '@/app/lib/email-senders/useLinks'
import { dnsColor, warmupInfo } from '@/app/lib/email-senders/types'
import { AssignCard, LinkRow, senderOf } from '@/app/admin/marketing/email-senders/LinkParts'

/* The Email senders section of an event workspace: which senders serve this event, whether they are ready, and the mail health of the event's own domain.  */
export default function EventEmailSenders({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params)
  const { data: reg, err: e1 } = useRegistry(); const L = useLinks()
  const err = e1 || L.err
  const head = <PageHeader eyebrow="Email" title="Email senders" description="The domains and mailboxes that send email for this event, and whether they are ready." />
  if (err) return <div style={{ padding: 24 }}>{head}<Card padded>{err}</Card></div>
  if (!reg || !L.data) return <div style={{ padding: 24 }}>{head}<Card padded>Loading…</Card></div>
  const ev = L.data.events.find(e => e.id === id)
  const ls = L.data.links.filter(l => l.event_id === id)
  const own = ls.map(l => senderOf(l, reg)).map(s => reg.domains.find(d => d.id === s.domainId)).filter((d, i, a) => d && a.indexOf(d) === i)
  const finished = ev && ['completed', 'cancelled'].includes(ev.status) && ls.length > 0
  return (
    <div style={{ padding: '24px', maxWidth: '900px' }}>
      {head}
      <div style={{ display: 'grid', gap: 12, marginTop: 16 }}>
        {finished && <Card padded color="amber">This event has finished. Retire its senders below or move them to another event.</Card>}
        <Card padded>
          <div style={{ fontWeight: 700 }}>Senders for this event</div>
          {ls.length === 0 ? <div style={{ color: 'var(--ink3)', marginTop: 4 }}>None assigned yet.</div> : ls.map(l => <LinkRow key={l.id} l={l} reg={reg} onEnd={L.end} />)}
        </Card>
        <Card padded>
          <div style={{ fontWeight: 700, marginBottom: 4 }}>Mail health of the domains involved</div>
          {own.length === 0 ? <div style={{ color: 'var(--ink3)' }}>Appears once a sender is assigned.</div> : own.map(d => d && (
            <div key={d.id} style={{ display: 'flex', gap: 8, padding: '4px 0' }}>
              <Link href={`/admin/marketing/email-senders/domains/${d.id}`} style={{ color: 'var(--teal)', fontWeight: 600 }}>{d.domain}</Link>
              {reg.checks[d.id] ? <Badge color={dnsColor(reg.checks[d.id].score)}>DNS {reg.checks[d.id].score}/40</Badge> : <Badge color="grey">not checked</Badge>}
            </div>))}
        </Card>
        {!finished && <AssignCard reg={reg} events={L.data.events} eventId={id} onAdd={b => L.add(b)} />}
        {ls.length > 0 && (() => {
          const boxes = ls.map(l => senderOf(l, reg).m).filter((m, i, a): m is NonNullable<typeof m> => !!m && a.indexOf(m) === i)
          const ready = boxes.filter(m => warmupInfo(m).status === 'Ready'); const dates = boxes.map(m => warmupInfo(m).sendReady).filter(Boolean).sort()
          const cap = ready.reduce((n, m) => n + (m.daily_limit ?? 0), 0)
          return <Card padded><div style={{ fontWeight: 700, marginBottom: 4 }}>Sending capacity for this event</div>
            <div style={{ fontSize: 13 }}>{boxes.length === 0 ? 'Only domains are assigned, no mailboxes yet.' : `${ready.length} of ${boxes.length} assigned mailbox${boxes.length > 1 ? 'es are' : ' is'} warmed up and ready, good for about ${cap} emails a day.${ready.length < boxes.length && dates.length ? ` All will be ready by ${dates[dates.length - 1]}.` : ''}`}</div>
            <div style={{ fontSize: 12, color: 'var(--ink3)', marginTop: 4 }}>See Marketing &gt; Email Senders &gt; Capacity to compare with your planned volume.</div></Card>
        })()}
      </div>
    </div>
  )
}
