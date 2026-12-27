'use client'
import Link from 'next/link'
import { Card, Badge } from '@/app/components/ui'
import PageHeader from '@/app/components/PageHeader'
import { useRegistry } from '@/app/lib/email-senders/useRegistry'
import { useLinks } from '@/app/lib/email-senders/useLinks'
import { AssignCard, LinkRow } from '../LinkParts'

/* Events: which senders serve which event, with readiness. Assign from here or from a domain page; every change is logged with a reason. */
export default function EventsPage() {
  const { data: reg, err: e1 } = useRegistry(); const L = useLinks()
  const err = e1 || L.err
  if (err) return <div style={{ padding: 24 }}><PageHeader eyebrow="Marketing · Email Senders" title="Events" description="" /><Card padded>{err}</Card></div>
  if (!reg || !L.data) return <div style={{ padding: 24 }}><PageHeader eyebrow="Marketing · Email Senders" title="Events" description="" /><Card padded>Loading…</Card></div>
  const { links, events } = L.data
  const byEvent = events.map(e => ({ e, ls: links.filter(l => l.event_id === e.id) }))
  const finished = byEvent.filter(x => x.ls.length && ['completed', 'cancelled'].includes(x.e.status))
  const live = byEvent.filter(x => !['completed', 'cancelled'].includes(x.e.status))
  return (
    <div style={{ padding: '24px', maxWidth: '1100px' }}>
      <PageHeader eyebrow="Marketing · Email Senders" title="Events" description="Which domains and mailboxes serve each event, and whether they are ready. One sender can serve several events." />
      <div style={{ display: 'grid', gap: 12, marginTop: 16 }}>
        {finished.length > 0 && <Card padded color="amber">
          <div style={{ fontWeight: 700 }}>Finished events still holding senders</div>
          <div style={{ fontSize: 13, margin: '4px 0' }}>Retire these senders or move them to another event so mailboxes are not left idle (a retired mailbox can become an unlicensed shared mailbox).</div>
          {finished.map(x => <div key={x.e.id}><b>{x.e.name}</b> ({x.e.status}){x.ls.map(l => <LinkRow key={l.id} l={l} reg={reg} onEnd={L.end} />)}</div>)}
        </Card>}
        <AssignCard reg={reg} events={events} onAdd={L.add} />
        {live.map(({ e, ls }) => (
          <Card padded key={e.id}>
            <div style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
              <Link href={`/admin/events/${e.id}/email-senders`} style={{ fontWeight: 700, color: 'var(--teal)' }}>{e.name}</Link>
              <Badge color="grey">{e.status}</Badge>{e.start && <span style={{ fontSize: 12, color: 'var(--ink3)' }}>{e.start.slice(0, 10)}</span>}
            </div>
            {ls.length === 0 ? <div style={{ fontSize: 13, color: 'var(--ink3)', marginTop: 4 }}>No senders assigned yet.</div> : ls.map(l => <LinkRow key={l.id} l={l} reg={reg} onEnd={L.end} />)}
          </Card>))}
      </div>
    </div>
  )
}
