'use client'
import { useEffect, useState } from 'react'
import { Card, Button, Badge } from '@/app/components/ui'
import type { AuditReport } from '@/app/lib/website-admin/seo-audit'
import { findingKey, type Check, type Finding, type Status } from '@/app/lib/website-admin/seo-audit-checks'

/* "Event website check": our own SEO audit, made for event sites (editions, event dates, archives, redirects, AI search). It reads the live site and lists what to fix; it never changes anything. */
type Acc = { id: string; path: string; rule_key: string; match: string; note: string | null; who: { name: string } | null }
const LABEL: Record<Status, string> = { fail: 'to fix', unknown: 'could not check', na: 'not relevant now', pass: 'fine' }
const COLOR = (c: Check) => c.status === 'pass' ? 'teal' : c.status === 'fail' ? (c.severity === 'high' ? 'red' : 'amber') : 'grey'
const IMPORTANCE = { high: 'important', medium: 'worth fixing', low: 'small' } as const
const ORDER: Status[] = ['fail', 'unknown', 'pass', 'na']
const RANK = { high: 0, medium: 1, low: 2 }
const when = (iso: string) => new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })
const grey: React.CSSProperties = { fontSize: '12px', color: 'var(--ink3)' }
const line = '1px solid var(--line, #2a3a44)'
const SHOW = 40
const canAccept = (f: Finding) => /^\/[A-Za-z0-9\-_./]*$/.test(f.path)

const getReport = (eventId: string) => fetch(`/api/events/website-admin/seo-audit?event_id=${eventId}`).then(r => r.json()) as Promise<{ report?: AuditReport | null; error?: string }>
const getAccepted = (eventId: string) => fetch(`/api/events/website-admin/content-accepted?event_id=${eventId}`).then(r => r.json()).then(d => ((d.accepted ?? []) as Acc[]).filter(a => a.rule_key.startsWith('seo:'))).catch(() => [] as Acc[])

export default function SeoAudit({ eventId }: { eventId: string }) {
  const [rep, setRep] = useState<AuditReport | null | undefined>(undefined)
  const [accepted, setAccepted] = useState<Acc[]>([])
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [open, setOpen] = useState<string | null>(null)
  const [showAcc, setShowAcc] = useState(false)

  useEffect(() => {
    let live = true
    Promise.all([getReport(eventId), getAccepted(eventId)]).then(([d, a]) => { if (!live) return; setRep(d.report ?? null); setAccepted(a); if (d.error) setError(d.error) }).catch(() => { if (live) { setRep(null); setError('The last check could not be loaded.') } })
    return () => { live = false }
  }, [eventId])

  async function run() {
    setBusy(true); setError('')
    const r = await fetch('/api/events/website-admin/seo-audit', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ event_id: eventId }) }).catch(() => null)
    const d = await r?.json().catch(() => null) as { report?: AuditReport; error?: string } | null
    if (d?.report) setRep(d.report); else setError(d?.error ?? 'The check failed. Try again.')
    setBusy(false)
  }
  async function refresh() { const [d, a] = await Promise.all([getReport(eventId).catch(() => null), getAccepted(eventId)]); if (d?.report) setRep(d.report); setAccepted(a) }
  async function accept(c: Check, f: Finding) {
    const r = await fetch('/api/events/website-admin/content-accepted', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ event_id: eventId, path: f.path, rule_key: `seo:${c.key}`, match: f.id }) }).catch(() => null)
    if (r?.ok) await refresh(); else setError('That could not be saved.')
  }
  async function undo(a: Acc) {
    const r = await fetch(`/api/events/website-admin/content-accepted?event_id=${eventId}&id=${a.id}`, { method: 'DELETE' }).catch(() => null)
    if (r?.ok) await refresh(); else setError('That could not be undone.')
  }

  const fresh = new Set(rep?.fresh ?? [])
  const groups = rep ? [...new Set(rep.checks.map(c => c.group))] : []
  const prev = rep && rep.history.length > 1 ? rep.history[rep.history.length - 2] : null
  return (
    <Card padded>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'start', gap: '12px', flexWrap: 'wrap' }}>
        <div style={{ flex: 1, minWidth: '260px' }}><div style={{ fontWeight: 700 }}>Event website check</div>
          <div style={{ fontSize: '13px', color: 'var(--ink3)', marginTop: '4px', lineHeight: 1.6 }}>Reads the live site the way Google and AI assistants do and checks what matters for an event: this edition&apos;s year and dates, past editions, redirects, dead links and how pages look in search. It only reads; nothing on the site is changed.</div></div>
        <Button variant="teal" onClick={run} disabled={busy}>{busy ? 'Checking… (about a minute)' : rep ? 'Check again' : 'Check the website'}</Button>
      </div>
      {error && <div style={{ marginTop: '10px', fontSize: '13px' }}><Badge color="red">error</Badge> {error}</div>}
      {rep === undefined && <div style={{ ...grey, marginTop: '10px' }}>Loading the last result…</div>}
      {rep === null && !error && <div style={{ ...grey, marginTop: '10px' }}>Not checked yet.</div>}
      {rep && (<>
        <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', alignItems: 'center', marginTop: '14px' }}>
          <Badge color={rep.tally.high ? 'red' : rep.tally.fail ? 'amber' : 'teal'}>{rep.tally.fail} of {rep.checks.length} checks need work{rep.tally.high ? `, ${rep.tally.high} important` : ''}</Badge>
          <Badge color="teal">{rep.tally.pass} fine</Badge>
          {rep.tally.unknown > 0 && <Badge color="grey">{rep.tally.unknown} could not check</Badge>}
          {rep.tally.na > 0 && <Badge color="grey">{rep.tally.na} not relevant now</Badge>}
          <span style={grey}>{when(rep.at)} · {rep.pages} pages · {rep.edition}</span>
        </div>
        {prev && <div style={{ ...grey, marginTop: '6px' }}>Since {when(prev.at)}: {rep.fixed} fixed, {rep.fresh.length} new.</div>}
        {groups.map(g => (
          <div key={g} style={{ marginTop: '16px' }}>
            <div style={{ fontWeight: 700, fontSize: '13px', marginBottom: '4px' }}>{g}</div>
            {rep.checks.filter(c => c.group === g).sort((a, b) => ORDER.indexOf(a.status) - ORDER.indexOf(b.status) || RANK[a.severity] - RANK[b.severity]).map(c => (
              <div key={c.key} style={{ borderTop: line, padding: '7px 0' }}>
                <button type="button" disabled={!c.findings.length} aria-expanded={open === c.key} onClick={() => setOpen(open === c.key ? null : c.key)}
                  style={{ display: 'flex', gap: '10px', alignItems: 'baseline', flexWrap: 'wrap', width: '100%', textAlign: 'left', background: 'none', border: 0, padding: 0, color: 'inherit', font: 'inherit', fontSize: '13px', cursor: c.findings.length ? 'pointer' : 'default' }}>
                  <Badge color={COLOR(c)}>{c.status === 'fail' ? `${c.findings.length} ${LABEL.fail}` : LABEL[c.status]}</Badge>
                  <span style={{ fontWeight: c.status === 'fail' ? 600 : 400 }}>{c.label}</span>
                  <span style={grey}>{c.status === 'fail' ? IMPORTANCE[c.severity] : c.summary}{c.accepted ? ` · ${c.accepted} marked as fine` : ''}</span>
                  {c.findings.some(f => fresh.has(findingKey(c.key, f))) && <Badge color="purple">new</Badge>}
                  {c.findings.length > 0 && <span style={{ ...grey, marginLeft: 'auto' }}>{open === c.key ? 'Hide' : 'Show'}</span>}
                </button>
                {open === c.key && (
                  <div style={{ margin: '8px 0 4px 8px', display: 'grid', gap: '5px', fontSize: '12px' }}>
                    <div style={{ lineHeight: 1.6 }}><strong>What to do:</strong> {c.fix}</div>
                    {c.summary.includes('could not be read') && <div style={grey}>{c.summary}</div>}
                    {c.findings.slice(0, SHOW).map(f => (
                      <div key={f.path + f.id} style={{ display: 'flex', gap: '8px', alignItems: 'baseline', flexWrap: 'wrap', overflowWrap: 'anywhere' }}>
                        <strong>{f.path}</strong><span style={{ color: 'var(--ink3)', flex: 1, minWidth: '200px' }}>{f.detail}{fresh.has(findingKey(c.key, f)) ? ' (new)' : ''}</span>
                        {canAccept(f) && <Button variant="ghost" onClick={() => accept(c, f)}>Fine as it is</Button>}
                      </div>))}
                    {c.findings.length > SHOW && <div style={grey}>…and {c.findings.length - SHOW} more</div>}
                  </div>)}
              </div>))}
          </div>))}
        <div style={{ marginTop: '16px' }}>
          <div style={{ fontWeight: 700, fontSize: '13px', marginBottom: '4px' }}>Searches worth going after</div>
          {rep.opportunities.length === 0 ? <div style={grey}>{rep.opportunitiesWhy || 'Nothing stands out in the last 28 days.'}</div> : rep.opportunities.map(o => (
            <div key={o.key} style={{ borderTop: line, padding: '6px 0', fontSize: '13px' }}><strong>{o.key}</strong> <span style={grey}>shown {o.impressions.toLocaleString()} times, {o.clicks} clicks. {o.why}</span></div>))}
        </div>
        {accepted.length > 0 && <div style={{ marginTop: '14px' }}>
          <Button variant="ghost" onClick={() => setShowAcc(v => !v)}>{showAcc ? 'Hide' : 'Show'} what was marked as fine ({accepted.length})</Button>
          {showAcc && accepted.map(a => (
            <div key={a.id} style={{ display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap', fontSize: '12px', padding: '4px 0' }}>
              <strong>{a.path}</strong><span style={grey}>{rep.checks.find(c => `seo:${c.key}` === a.rule_key)?.label ?? a.rule_key}: {a.match}{a.who ? ` · ${a.who.name}` : ''}</span><Button variant="ghost" onClick={() => undo(a)}>Undo</Button>
            </div>))}
        </div>}
      </>)}
    </Card>
  )
}
