'use client'
import { useCallback, useEffect, useState } from 'react'
import { Badge, Button, Card } from '@/app/components/ui'
import type { BadgeColor } from '@/app/components/ui'

type Item = { id: string; section: string; kind: string; source: string; level: number; status: string; title: string; summary: string | null; site_domain: string | null; links: { label: string; url: string }[]; steps: { title: string; detail: string; link?: string }[]; handled: { at: string; action: string; ok: boolean; detail: string; changeId?: string }[]; assignee_name: string | null; deadline: string | null; received_at: string; alerted_at: string | null; snoozed_until: string | null }
const STATUS: Record<string, { label: string; color: BadgeColor }> = { needs_human: { label: 'Needs a person', color: 'red' }, acknowledged: { label: 'Acknowledged', color: 'amber' }, snoozed: { label: 'Snoozed', color: 'grey' }, done_auto: { label: 'Handled automatically', color: 'teal' }, resolved: { label: 'Resolved', color: 'grey' }, ignored: { label: 'Ignored', color: 'grey' } }
const LEVEL = ['Logged only', 'Checked automatically', 'Changed automatically', 'Needs a person']

/* The log for one section (or all): what came in, what was done automatically, and what is waiting for a person. */
export default function SignalLog({ section, canAdmin }: { section?: string; canAdmin: boolean }) {
  const [filter, setFilter] = useState<'open' | 'done_auto' | 'resolved' | 'all'>('open')
  const [items, setItems] = useState<Item[] | null>(null); const [err, setErr] = useState(''); const [open, setOpen] = useState<string | null>(null)
  const load = useCallback(() => { fetch(`/api/signals/items?status=${filter}${section ? `&section=${section}` : ''}`).then(r => r.json()).then(x => x.error ? setErr(x.error) : (setErr(''), setItems(x.items))).catch(() => setErr('Could not load.')) }, [filter, section])
  useEffect(() => { load() }, [load])
  async function act(id: string, action: string) { const r = await fetch('/api/signals/items', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id, action }) }); const j = await r.json().catch(() => ({})); if (!r.ok) setErr(j.error ?? 'Failed'); else load() }
  return (
    <div style={{ display: 'grid', gap: 12 }}>
      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }} role="group" aria-label="Filter">
        {([['open', 'Waiting for a person'], ['done_auto', 'Handled automatically'], ['resolved', 'Resolved'], ['all', 'Everything']] as const).map(([k, l]) => <Button key={k} variant={filter === k ? 'teal' : 'ghost'} onClick={() => setFilter(k)}>{l}</Button>)}
      </div>
      {err && <Card padded color="red">{err}</Card>}
      {!items && !err && <Card padded>Loading…</Card>}
      {items?.length === 0 && <Card padded>Nothing here. {filter === 'open' ? 'No signals are waiting for a person.' : ''}</Card>}
      {items?.map(i => { const st = STATUS[i.status] ?? { label: i.status, color: 'grey' as BadgeColor }; const isOpen = open === i.id; const active = ['needs_human', 'acknowledged', 'snoozed'].includes(i.status); return (
        <Card padded key={i.id} color={i.status === 'needs_human' ? 'red' : undefined}>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
            <Badge color={st.color}>{st.label}</Badge>
            <b style={{ cursor: 'pointer' }} onClick={() => setOpen(isOpen ? null : i.id)}>{i.title}</b>
            <span style={{ flex: 1 }} />
            <span style={{ fontSize: 12, color: 'var(--ink3)' }}>{new Date(i.received_at).toLocaleDateString()}{i.assignee_name ? ` · ${i.assignee_name}` : ''}{i.deadline ? ` · deadline ${i.deadline}` : ''}</span>
          </div>
          {i.summary && <div style={{ fontSize: 13, marginTop: 4 }}>{i.summary}</div>}
          {isOpen && <div style={{ display: 'grid', gap: 8, marginTop: 10, fontSize: 13 }}>
            <div style={{ color: 'var(--ink3)' }}>{LEVEL[i.level]}{i.site_domain ? ` · ${i.site_domain}` : ''}{i.source ? ` · ${i.source.replace(/_/g, ' ')}` : ''}</div>
            {i.handled.length > 0 && <div><b>What EventPilot did</b><ul style={{ margin: '4px 0 0 18px' }}>{i.handled.map((h, n) => <li key={n}>{h.detail}{h.changeId && canAdmin && <> <a href="#" style={{ color: 'var(--teal)' }} onClick={async e => { e.preventDefault(); const r = await fetch('/api/signals/changes', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: h.changeId }) }); const j = await r.json().catch(() => ({})); setErr(r.ok ? '' : j.detail ?? j.error ?? 'Could not undo'); load() }}>Undo</a></>}</li>)}</ul></div>}
            {i.steps.length > 0 && <div><b>What to do</b><ol style={{ margin: '4px 0 0 18px' }}>{i.steps.map((s, n) => <li key={n}><b>{s.title}</b>. {s.detail}{s.link && <> <a href={s.link} target="_blank" rel="noreferrer" style={{ color: 'var(--teal)' }}>Open</a></>}</li>)}</ol></div>}
            {i.links.length > 0 && <div>{i.links.map(l => <a key={l.url} href={l.url} target="_blank" rel="noreferrer" style={{ color: 'var(--teal)', marginRight: 12 }}>{l.label}</a>)}</div>}
          </div>}
          {active && <div style={{ display: 'flex', gap: 6, marginTop: 10, flexWrap: 'wrap' }}>
            {i.status === 'needs_human' && <Button variant="amber" onClick={() => act(i.id, 'acknowledge')}>I am on it</Button>}
            <Button variant="success" onClick={() => act(i.id, 'resolve')}>Mark resolved</Button>
            <Button variant="ghost" onClick={() => act(i.id, 'snooze')}>Snooze 3 days</Button>
          </div>}
          {i.status === 'resolved' && canAdmin && <div style={{ marginTop: 10 }}><Button variant="ghost" onClick={() => act(i.id, 'reopen')}>Reopen</Button></div>}
        </Card>) })}
    </div>
  )
}
