'use client'
import { useCallback, useEffect, useState } from 'react'
import { Badge, Button, Card } from '@/app/components/ui'
import PageHeader from '@/app/components/PageHeader'
import { api, Err, small, td, th } from '@/app/components/smart-data/kit'
import { KINDS, PAGE, type Cleanup, type CleanupPerson, type Count, type Kind } from '@/app/lib/smart-data/cleanup-kinds'

const n = (x: number) => x.toLocaleString('en-GB'), sum = (c: Count[], k: 'ticked' | 'phones' | 'removed' | 'merged' | 'skipped') => c.reduce((a, x) => a + x[k], 0)
const monthName = (m: string) => new Date(`${m}-15T12:00:00Z`).toLocaleDateString('en-GB', { month: 'long', year: 'numeric' })
const STATUS: Record<Cleanup['status'], string> = { proposed: 'Waiting for a decision', approved: 'Running', done: 'Done', dismissed: 'Nothing removed', expired: 'Not decided in time, nothing removed' }

export default function CleanUpPage() {
  const [d, setD] = useState<{ cleanups: Cleanup[]; names: Record<string, string> } | null>(null), [err, setErr] = useState(''), [busy, setBusy] = useState(false), [sure, setSure] = useState(false)
  const load = useCallback(() => api<{ cleanups: Cleanup[]; names: Record<string, string> }>('/api/smart-data/cleanup').then(r => r.error ? setErr(r.error) : setD(r)), [])
  useEffect(() => { void load() }, [load])
  const running = d?.cleanups.some(c => c.status === 'approved')
  useEffect(() => { if (!running) return; const t = setInterval(() => void load(), 5000); return () => clearInterval(t) }, [running, load])
  async function send(b: Record<string, unknown>) {
    setErr(''); setBusy(true)
    const r = await api('/api/smart-data/cleanup', b)
    setBusy(false); setSure(false)
    if (r.error) setErr(r.error)
    await load()
  }
  const open = d?.cleanups.find(c => c.status === 'proposed'), ticked = open ? sum(open.counts, 'ticked') : 0, past = d?.cleanups.filter(c => c !== open) ?? []
  return (
    <div>
      <PageHeader eyebrow="Smart Data" title="Clean-up" description="Once a month the app proposes records to remove or join. Nothing changes until you approve it, and HubSpot is never touched." />
      <div style={{ padding: 24, maxWidth: 1080, display: 'grid', gap: 14 }}>
        <Err>{err}</Err>
        {!d && !err && <Card padded>Loading…</Card>}
        {d && !open && <Card padded>There is nothing to decide now. The next proposal comes at the start of the month.</Card>}
        {open && <>
          {(Object.keys(KINDS) as Kind[]).map(k => { const c = open.counts.find(x => x.kind === k); return c ? <KindCard key={`${open.id}${k}`} id={open.id} count={c} busy={busy} send={send} /> : null })}
          <Card padded><div style={{ display: 'grid', gap: 10 }}>
            <b>{ticked ? `${n(ticked)} records are ticked for ${monthName(open.month)}` : 'Nobody is ticked'}</b>
            <span style={small}>Anyone on an open request is never proposed. Anyone used after this proposal was made is left alone. The credit log and the record of what was sent to HubSpot are kept.</span>
            {sure ? <div style={{ display: 'grid', gap: 10 }}><div>This removes or joins {n(ticked)} records in Smart Data for good. It cannot be undone.{sum(open.counts, 'phones') > 0 && <b> {n(sum(open.counts, 'phones'))} of them hold a phone number, which costs credits to buy again.</b>}</div><div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}><Button variant="red" disabled={busy} onClick={() => void send({ action: 'approve', id: open.id, mark: open.mark })}>Yes, clean up {n(ticked)} records</Button><Button variant="ghost" onClick={() => setSure(false)}>Go back</Button></div></div>
              : <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}><Button disabled={busy || !ticked} onClick={() => setSure(true)}>Approve clean-up</Button><Button variant="ghost" disabled={busy} onClick={() => void send({ action: 'dismiss', id: open.id })}>Keep everything this month</Button></div>}
          </div></Card>
        </>}
        {!!past.length && <Card padded><b>Earlier</b><table style={{ width: '100%', borderCollapse: 'collapse', marginTop: 8 }}><thead><tr>{['Month', 'Result', 'Removed', 'Joined', 'Left alone', 'Decided by'].map(h => <th key={h} style={th}>{h}</th>)}</tr></thead>
          <tbody>{past.map(c => <tr key={c.id}><td style={td}>{monthName(c.month)}</td><td style={td}>{STATUS[c.status]}{c.status === 'approved' && `: ${n(sum(c.counts, 'removed') + sum(c.counts, 'merged') + sum(c.counts, 'skipped'))} of ${n(sum(c.counts, 'ticked'))}`}</td><td style={td}>{n(sum(c.counts, 'removed'))}</td><td style={td}>{n(sum(c.counts, 'merged'))}</td><td style={td}>{n(sum(c.counts, 'skipped'))}</td><td style={td}>{c.decided_by ? d?.names[c.decided_by] ?? '—' : '—'}</td></tr>)}</tbody></table></Card>}
      </div>
    </div>
  )
}

function KindCard({ id, count, busy, send }: { id: string; count: Count; busy: boolean; send: (b: Record<string, unknown>) => Promise<void> }) {
  const [open, setOpen] = useState(false), [page, setPage] = useState(0), [rows, setRows] = useState<CleanupPerson[] | null>(null), [err, setErr] = useState(''), [title, what] = KINDS[count.kind], dup = count.kind === 'duplicate'
  const load = useCallback(() => api<{ people: CleanupPerson[] }>(`/api/smart-data/cleanup?id=${id}&kind=${count.kind}&page=${page}`).then(r => { if (r.error) setErr(r.error); else { setErr(''); setRows(r.people) } }), [id, count.kind, page])
  useEffect(() => { if (open) void load() }, [open, load])
  const tick = (b: Record<string, unknown>) => send({ action: 'tick', id, ...b }).then(() => { if (open) void load() }), pages = Math.ceil(count.total / PAGE)
  const person = (p: CleanupPerson['contact']) => p ? <><div>{p.linkedin_url ? <a href={p.linkedin_url} target="_blank" rel="noreferrer">{p.full_name || 'No name'}</a> : p.full_name || 'No name'}</div><div style={small}>{[p.job_title, p.company?.name].filter(Boolean).join(', ')}</div>{p.phones.map(x => <div key={x.phone} style={small}>{x.phone}</div>)}{p.emails.map(e => <div key={e.email} style={small}>{e.email} ({e.status})</div>)}</> : <span style={small}>No longer held</span>
  return (
    <Card padded><div style={{ display: 'grid', gap: 10 }}>
      <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}><b>{title}</b><Badge>{`${n(count.ticked)} of ${n(count.total)} ticked`}</Badge></div>
      <span style={small}>{what}</span>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}><Button variant="ghost" onClick={() => setOpen(!open)}>{open ? 'Hide the list' : 'Look through the list'}</Button><Button variant="ghost" disabled={busy || count.ticked === count.total} onClick={() => void tick({ kind: count.kind, on: true })}>{dup ? 'Tick all with the same email' : count.kind === 'old' ? 'Tick all' : 'Tick all without a phone number'}</Button><Button variant="ghost" disabled={busy || !count.ticked} onClick={() => void tick({ kind: count.kind, on: false })}>Untick all</Button></div>
      <Err>{err}</Err>
      {open && !rows && !err && <span style={small}>Loading…</span>}
      {open && rows && <><div style={{ overflowX: 'auto' }}><table style={{ width: '100%', borderCollapse: 'collapse' }}><thead><tr>{['', dup ? 'Joined into the other' : 'Person', dup ? 'Record that stays' : '', 'Why'].map((h, i) => <th key={i} style={th}>{h}</th>)}</tr></thead>
        <tbody>{rows.map(p => <tr key={p.id}><td style={td}><input type="checkbox" aria-label={`Include ${p.contact?.full_name ?? 'this record'}`} checked={p.tick} disabled={busy} onChange={e => void tick({ items: [p.id], on: e.target.checked })} /></td><td style={td}>{person(p.contact)}</td><td style={td}>{dup && person(p.keep)}</td><td style={td}>{p.why}</td></tr>)}</tbody></table></div>
        {pages > 1 && <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}><Button variant="ghost" disabled={!page} onClick={() => setPage(page - 1)}>Previous</Button><span style={small}>Page {page + 1} of {n(pages)}</span><Button variant="ghost" disabled={page + 1 >= pages} onClick={() => setPage(page + 1)}>Next</Button></div>}</>}
    </div></Card>
  )
}
