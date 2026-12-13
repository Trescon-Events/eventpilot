'use client'
import { useState } from 'react'
import { Card, Button, Badge } from '@/app/components/ui'

/* "Check website content": runs the event's content rules over every current-edition page. Warnings only; nothing is changed or blocked. */
type F = { rule_key: string; severity: 'error' | 'warning'; message: string; match: string; suggested_fix?: string }
type R = { path: string; findings: F[]; numbers: string[]; isNew: F[]; rechecked: boolean }
type Out = { error?: string; scannedAt?: string; pages?: number; rechecked?: number; usedFallback?: boolean; sourceEventName?: string | null; results?: R[]; newCount?: number }

export default function ContentCheck({ eventId }: { eventId: string }) {
  const [out, setOut] = useState<Out | null>(null)
  const [busy, setBusy] = useState(false)
  const [open, setOpen] = useState<string | null>(null)
  async function run(force: boolean) {
    setBusy(true); setOut(null)
    const r = await fetch('/api/events/website-admin/content-scan', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ event_id: eventId, force }) }).catch(() => null)
    setOut(r ? await r.json().catch(() => ({ error: 'The check failed.' })) : { error: 'The check failed.' }); setBusy(false)
  }
  const bad = (out?.results ?? []).filter(r => r.findings.length || r.numbers.length)
  return (
    <div style={{ display: 'grid', gap: '16px', maxWidth: '1000px' }}>
      <Card padded>
        <div style={{ fontWeight: 700 }}>Check website content</div>
        <div style={{ fontSize: '13px', color: 'var(--ink3)', margin: '4px 0 10px', lineHeight: 1.6 }}>Reads every page of the current edition (the 2026 archive is skipped) and checks the wording against this event&apos;s content rules. It only warns; nothing is changed or blocked. It also runs daily and tells the people chosen under Access when something new appears. Pages that haven&apos;t changed since the last check are not re-read.</div>
        <div style={{ display: 'flex', gap: '10px' }}>
          <Button variant="teal" onClick={() => run(false)} disabled={busy}>{busy ? 'Checking… (up to a minute)' : 'Check website content'}</Button>
          <Button variant="ghost" onClick={() => run(true)} disabled={busy}>Re-check every page</Button>
        </div>
      </Card>
      {out?.error && <Card padded><Badge color="red">error</Badge> <span style={{ fontSize: '13px' }}>{out.error}</span></Card>}
      {out?.results && (
        <Card padded>
          <div style={{ fontSize: '13px', marginBottom: '8px' }}>
            {out.pages} pages · {out.rechecked} re-checked · <strong>{bad.length}</strong> page(s) with something to review{out.newCount ? ` · ${out.newCount} new since last check` : ''}.
            {out.usedFallback && <div style={{ marginTop: '4px' }}><Badge color="amber">using {out.sourceEventName} guidelines</Badge> This event has no reference docs of its own yet.</div>}
          </div>
          {bad.length === 0 && <div style={{ fontSize: '13px' }}><Badge color="teal">all clear</Badge> No rule issues found.</div>}
          {bad.map(r => (
            <div key={r.path} style={{ borderTop: '1px solid var(--line, #2a3a44)', padding: '6px 0' }}>
              <div style={{ display: 'flex', gap: '10px', alignItems: 'center', fontSize: '13px', cursor: 'pointer' }} onClick={() => setOpen(open === r.path ? null : r.path)}>
                <Badge color={r.findings.some(f => f.severity === 'error') ? 'red' : 'amber'}>{r.findings.length + (r.numbers.length ? 1 : 0)}</Badge><span>{r.path}</span>{r.isNew.length > 0 && <Badge color="purple">new</Badge>}
              </div>
              {open === r.path && <div style={{ margin: '6px 0 2px 8px', display: 'grid', gap: '3px', fontSize: '12px' }}>
                {r.findings.slice(0, 40).map((f, i) => <div key={i} style={{ color: f.severity === 'error' ? 'var(--red, #c0392b)' : 'var(--amber, #d68910)' }}>{f.message} (&ldquo;{f.match}&rdquo;){f.suggested_fix ? ` → use ${f.suggested_fix}` : ''}</div>)}
                {r.numbers.length > 0 && <div style={{ color: 'var(--amber, #d68910)' }}>Number(s) not in the approved figures: {r.numbers.join(', ')}</div>}
              </div>}
            </div>))}
        </Card>)}
    </div>
  )
}
