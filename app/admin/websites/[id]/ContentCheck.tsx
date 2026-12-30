'use client'
import { useEffect, useState } from 'react'
import { Card, Button, Badge } from '@/app/components/ui'

/* "Check website content": runs the event's content rules over every current-edition page. Warnings only; nothing is changed or blocked. */
type F = { rule_key: string; severity: 'error' | 'warning'; message: string; match: string; suggested_fix?: string }
type R = { path: string; findings: F[]; numbers: string[]; isNew: F[]; rechecked: boolean }
type Acc = { id: string; path: string; rule_key: string; match: string; note: string | null; created_at: string; who: { name: string } | null }
type Out = { error?: string; scannedAt?: string; pages?: number; rechecked?: number; usedFallback?: boolean; sourceEventName?: string | null; results?: R[]; newCount?: number }

const group = (fs: F[]) => { const m = new Map<string, { f: F; n: number }>(); for (const f of fs) { const k = f.rule_key + '|' + f.match; const g = m.get(k); if (g) g.n++; else m.set(k, { f, n: 1 }) } return [...m.values()].sort((a, b) => (a.f.severity === b.f.severity ? b.n - a.n : a.f.severity === 'error' ? -1 : 1)) }

const wording = (a?: Acc[]) => (a ?? []).filter(x => !x.rule_key.startsWith('seo:'))   // the SEO tab keeps its own accepted findings in the same table

export default function ContentCheck({ eventId }: { eventId: string }) {
  const [out, setOut] = useState<Out | null>(null)
  const [busy, setBusy] = useState(false)
  const [open, setOpen] = useState<string | null>(null)
  const [accepted, setAccepted] = useState<Acc[]>([])
  const [showAcc, setShowAcc] = useState(false)
  const [note, setNote] = useState('')
  const loadAcc = () => fetch(`/api/events/website-admin/content-accepted?event_id=${eventId}`).then(r => r.json()).then(d => setAccepted(wording(d.accepted))).catch(() => {})
  useEffect(() => { let live = true; fetch(`/api/events/website-admin/content-accepted?event_id=${eventId}`).then(r => r.json()).then(d => { if (live) setAccepted(wording(d.accepted)) }).catch(() => {}); return () => { live = false } }, [eventId])
  async function accept(path: string, f: F, scope: 'page' | 'site') {
    const r = await fetch('/api/events/website-admin/content-accepted', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ event_id: eventId, path: scope === 'site' ? '*' : path, rule_key: f.rule_key, match: f.match, note }) })
    if (!r.ok) return
    setOut(o => o && o.results ? { ...o, results: o.results.map(x => (scope === 'site' || x.path === path) ? { ...x, findings: x.findings.filter(y => !(y.rule_key === f.rule_key && y.match === f.match)), isNew: x.isNew.filter(y => !(y.rule_key === f.rule_key && y.match === f.match)) } : x) } : o)
    loadAcc()
  }
  async function undo(a: Acc) {
    const r = await fetch(`/api/events/website-admin/content-accepted?event_id=${eventId}&id=${a.id}`, { method: 'DELETE' })
    if (r.ok) loadAcc()
  }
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
      <Card padded>
        <div style={{ display: 'flex', gap: '10px', alignItems: 'center', flexWrap: 'wrap' }}>
          <input value={note} onChange={e => setNote(e.target.value)} placeholder="Why is it fine? (optional note kept with the acceptance)" style={{ flex: 1, minWidth: '240px', padding: '8px 10px', borderRadius: '8px', border: '1px solid var(--line, #2a3a44)', background: 'transparent', color: 'inherit', fontSize: '13px' }} />
          <Button variant="ghost" onClick={() => setShowAcc(v => !v)}>{showAcc ? 'Hide' : 'Show'} accepted ({accepted.length})</Button>
        </div>
        {showAcc && (accepted.length === 0 ? <div style={{ fontSize: '13px', marginTop: '8px' }}>Nothing accepted yet.</div> : accepted.map(a => (
          <div key={a.id} style={{ display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap', fontSize: '12px', padding: '4px 0' }}>
            <Badge color="grey">{a.path === '*' ? 'everywhere' : a.path}</Badge><span>{a.rule_key} · &ldquo;{a.match}&rdquo;{a.note ? ` · ${a.note}` : ''}{a.who ? ` · ${a.who.name}` : ''}</span>
            <Button variant="ghost" onClick={() => undo(a)}>Undo</Button>
          </div>)))}
        {showAcc && accepted.length > 0 && <div style={{ fontSize: '11px', color: 'var(--ink3)' }}>After an undo, run the check again to see it back in the list.</div>}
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
              {open === r.path && <div style={{ margin: '6px 0 2px 8px', display: 'grid', gap: '4px', fontSize: '12px' }}>
                {group(r.findings).slice(0, 40).map(g => (
                  <div key={g.f.rule_key + g.f.match} style={{ display: 'flex', gap: '8px', alignItems: 'baseline', flexWrap: 'wrap' }}>
                    <span style={{ color: g.f.severity === 'error' ? 'var(--red, #c0392b)' : 'var(--amber, #d68910)' }}>{g.f.message} (&ldquo;{g.f.match}&rdquo;{g.n > 1 ? ` ×${g.n}` : ''}){g.f.suggested_fix ? ` → use ${g.f.suggested_fix}` : ''}</span>
                    <Button variant="ghost" onClick={() => accept(r.path, g.f, 'page')}>Accept on this page</Button>
                    <Button variant="ghost" onClick={() => accept(r.path, g.f, 'site')}>Accept everywhere</Button>
                  </div>))}
                {r.numbers.length > 0 && <div style={{ color: 'var(--amber, #d68910)' }}>Number(s) not in the approved figures: {r.numbers.join(', ')}</div>}
              </div>}
            </div>))}
        </Card>)}
    </div>
  )
}
