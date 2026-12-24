'use client'
import { useCallback, useEffect, useState } from 'react'
import { Card, Badge, Button } from '@/app/components/ui'
import PageHeader from '@/app/components/PageHeader'
import { useLevel } from '@/app/lib/email-senders/useLevel'

/* Guided tasks: everything EventPilot cannot do by itself, as numbered steps. Tick each step as it is done (who and when are recorded). EventPilot closes a task on its own when it can verify the result. */
type Task = { id: string; kind: string; domain: string | null; title: string; summary: string | null; steps: { title: string; detail: string; link?: string }[]; progress: Record<string, { by: string; at: string }>; status: string; due_at: string | null; completed_at: string | null; completed_by: string | null; note: string | null }
const when = (s: string) => new Date(s).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })

export default function TasksPage() {
  const level = useLevel()
  const [d, setD] = useState<{ open: Task[]; closed: Task[] } | null>(null); const [err, setErr] = useState(''); const [now] = useState(() => Date.now())
  const load = useCallback(() => fetch('/api/marketing/email-senders/tasks').then(r => r.json()).then(j => j.error ? setErr(j.error) : setD(j)).catch(() => setErr('Could not load.')), [])
  useEffect(() => { load() }, [load])
  async function tick(t: Task, i: number, done: boolean) { await fetch('/api/marketing/email-senders/tasks/step', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: t.id, step: i, done }) }); load() }
  async function dismiss(t: Task) {
    const reason = window.prompt(`Why is "${t.title}" no longer needed?`); if (!reason) return
    const r = await fetch('/api/marketing/email-senders/tasks/dismiss', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: t.id, reason }) }).then(x => x.json()); if (r.error) setErr(r.error); load()
  }
  const head = <PageHeader eyebrow="Email Senders" title="Tasks" description="What still needs a person, step by step. EventPilot creates each task, tracks the steps, and closes it itself when it can verify the result." />
  if (err) return <div style={{ padding: 24 }}>{head}<Card padded>{err}</Card></div>
  if (!d) return <div style={{ padding: 24 }}>{head}<Card padded>Loading…</Card></div>
  return (
    <div style={{ padding: 24, maxWidth: 900 }}>
      {head}
      <div style={{ display: 'grid', gap: 12, marginTop: 16 }}>
        {!d.open.length && <Card padded>Nothing waiting for a person. EventPilot is handling everything else.</Card>}
        {d.open.map(t => {
          const done = t.steps.filter((_, i) => t.progress[String(i)]).length, late = !!t.due_at && new Date(t.due_at).getTime() < now
          return (
            <Card key={t.id} padded>
              <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                <div style={{ fontWeight: 700, fontSize: 15 }}>{t.title}</div>
                <Badge color={late ? 'red' : 'amber'}>{late ? 'overdue' : 'open'}{t.due_at ? ` · due ${when(t.due_at)}` : ''}</Badge><Badge color="grey">{done}/{t.steps.length} steps</Badge>
                <div style={{ flex: 1 }} />{level === 'admin' && <Button variant="ghost" onClick={() => dismiss(t)}>Not needed</Button>}
              </div>
              {t.summary && <div style={{ fontSize: 13, color: 'var(--ink3)', margin: '6px 0 10px' }}>{t.summary}</div>}
              <ol style={{ margin: 0, padding: 0, listStyle: 'none', display: 'grid', gap: 8 }}>
                {t.steps.map((s, i) => { const p = t.progress[String(i)]; return (
                  <li key={i} style={{ display: 'flex', gap: 10, alignItems: 'flex-start' }}>
                    <input type="checkbox" aria-label={`Step ${i + 1} done`} checked={!!p} onChange={e => tick(t, i, e.target.checked)} style={{ marginTop: 4 }} />
                    <div><div style={{ fontWeight: 600, textDecoration: p ? 'line-through' : 'none' }}>{i + 1}. {s.title}</div>
                      <div style={{ fontSize: 13 }}>{s.detail}{s.link && <> <a href={s.link} target={s.link.startsWith('http') ? '_blank' : undefined} rel="noreferrer" style={{ color: 'var(--teal)' }}>Open</a></>}</div>
                      {p && <div style={{ fontSize: 12, color: 'var(--ink3)' }}>Done by {p.by}, {when(p.at)}</div>}</div>
                  </li>) })}
              </ol>
            </Card>)
        })}
        {d.closed.length > 0 && <Card padded>
          <div style={{ fontWeight: 700, marginBottom: 8 }}>Recently closed</div>
          {d.closed.map(t => <div key={t.id} style={{ borderTop: '1px solid var(--border, #eee)', padding: '6px 0', fontSize: 13 }}>
            <Badge color={t.status === 'done' ? 'teal' : 'grey'}>{t.status === 'done' ? 'done' : 'not needed'}</Badge> {t.title} <span style={{ color: 'var(--ink3)' }}>· {t.completed_by}{t.completed_at ? `, ${when(t.completed_at)}` : ''}{t.note ? `. ${t.note}` : ''}</span></div>)}
        </Card>}
      </div>
    </div>)
}
