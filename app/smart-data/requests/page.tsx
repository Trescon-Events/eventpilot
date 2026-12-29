'use client'
import { Suspense, useEffect, useState } from 'react'
import Link from 'next/link'
import { useRouter, useSearchParams } from 'next/navigation'
import { Button, Card } from '@/app/components/ui'
import PageHeader from '@/app/components/PageHeader'
import { api, Err, StageBadge, td, th } from '@/app/components/smart-data/kit'
import type { Side, Stage } from '@/app/lib/smart-data/request-flow'

type Row = { id: string; number: number; name: string; stage: Stage; side: Side | null; needed_by: string | null; event: { name: string } | null; umbrella: { name: string } | null; requester: { name: string; is_active: boolean } | null; assignee: { name: string; is_active: boolean } | null; counts: { total: number; ready?: number; sent: number } }

export default function RequestsPage() { return <Suspense><List /></Suspense> }

function List() {
  const q = useSearchParams(), router = useRouter(), event = q.get('event'), [me, setMe] = useState<{ drt: boolean; lead: boolean } | null>(null)
  const view = q.get('view') ?? (event && me?.drt ? 'all' : 'mine'), page = Number(q.get('page')) || 0
  const [d, setD] = useState<{ key: string; requests: Row[]; more: boolean } | null>(null), [err, setErr] = useState('')
  const key = `view=${view}&page=${page}${event ? `&event=${event}` : ''}`
  useEffect(() => { void api<{ me: { drt: boolean; lead: boolean } }>('/api/smart-data/options').then(r => r.error ? setErr(r.error) : setMe(r.me)) }, [])
  useEffect(() => {
    if (!me) return
    let on = true
    void api<{ requests: Row[]; more: boolean }>(`/api/smart-data/requests?${key}`).then(r => { if (!on) return; if (r.error) setErr(r.error); else { setErr(''); setD({ key, ...r }) } })
    return () => { on = false }
  }, [key, me])
  const go = (v: string, p = 0) => router.push(`/smart-data/requests?view=${v}${p ? `&page=${p}` : ''}${event ? `&event=${event}` : ''}`)
  const tabs = [['mine', 'Raised by me'], ['waiting', 'Waiting for me'], ...(me?.drt ? [['all', 'All requests']] : []), ...(me?.lead ? [['owner', 'Needs a new owner']] : [])]
  const person = (p: Row['requester']) => p ? <span style={p.is_active ? undefined : { color: 'var(--red)' }}>{p.name}{p.is_active ? '' : ' (left)'}</span> : 'Nobody yet'
  return (
    <div>
      <PageHeader eyebrow="Smart Data" title="Data requests" description={event ? 'Requests for one event.' : 'Ask the Data Research Team for contacts, and follow each request here.'} actions={<Button href={`/smart-data/requests/new${event ? `?event=${event}` : ''}`}>New request</Button>} />
      <div style={{ padding: 24, display: 'grid', gap: 14 }}>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>{tabs.map(([k, l]) => <Button key={k} variant={view === k ? 'solid' : 'ghost'} onClick={() => go(k)}>{l}</Button>)}{event && <Button variant="ghost" onClick={() => router.push(`/smart-data/requests?view=${view}`)}>Show every event</Button>}</div>
        <Err>{err}</Err>
        {!err && d?.key !== key && <Card padded>Loading…</Card>}
        {d?.key === key && (d.requests.length === 0 ? <Card padded>{view === 'waiting' ? 'Nothing is waiting for you.' : view === 'owner' ? 'Every open request has an active owner.' : 'No requests yet.'}</Card> : (
          <Card padded><div style={{ overflowX: 'auto' }}><table style={{ width: '100%', borderCollapse: 'collapse' }}>
            <thead><tr>{['Request', 'Event', 'Stage', 'People', 'Raised by', 'Working on it', 'Needed by'].map(h => <th key={h} style={th}>{h}</th>)}</tr></thead>
            <tbody>{d.requests.map(r => <tr key={r.id}>
              <td style={td}><Link href={`/smart-data/requests/${r.id}`} style={{ fontWeight: 700, color: 'var(--ink)' }}>{r.number}. {r.name}</Link></td>
              <td style={td}>{r.event?.name ?? r.umbrella?.name ?? 'No event'}</td><td style={td}><StageBadge stage={r.stage} side={r.side} /></td>
              <td style={td}>{r.counts.total.toLocaleString('en-GB')}{r.counts.sent ? `, ${r.counts.sent.toLocaleString('en-GB')} in HubSpot` : ''}</td><td style={td}>{person(r.requester)}</td><td style={td}>{person(r.assignee)}</td><td style={td}>{r.needed_by?.split('-').reverse().join('/') ?? '—'}</td>
            </tr>)}</tbody>
          </table></div></Card>
        ))}
        {(page > 0 || d?.more) && <div style={{ display: 'flex', gap: 8 }}><Button variant="ghost" disabled={!page} onClick={() => go(view, page - 1)}>Previous</Button><Button variant="ghost" disabled={!d?.more} onClick={() => go(view, page + 1)}>Next</Button></div>}
      </div>
    </div>
  )
}
