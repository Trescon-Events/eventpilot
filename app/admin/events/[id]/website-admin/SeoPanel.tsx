'use client'
import { useEffect, useState } from 'react'
import { Card, Button, Badge } from '@/app/components/ui'
import SeoEditor from './SeoEditor'

/* SEO tab (read-only): how the site performs in Google (Search Console) and a page-by-page audit of the live site's own sitemap. Nothing here changes the site. */

type Row = { key: string; clicks: number; impressions: number; ctr: number; position: number }
type Tot = { clicks: number; impressions: number; ctr: number; position: number }
type Perf = { connected: boolean; error?: string; range?: { start: string; end: string }; current?: Tot; previous?: Tot; queries?: Row[]; pages?: Row[] }
type Issue = { key: string; label: string; urls: string[] }
type Audit = { error?: string; crawled?: number; capped?: boolean; issues?: Issue[] }

const n = (x: number) => Math.round(x).toLocaleString()
const pct = (x: number) => `${(x * 100).toFixed(1)}%`
function change(cur: number, prev: number, lowerIsBetter = false) {
  if (!prev) return null
  const d = ((cur - prev) / prev) * 100
  const good = lowerIsBetter ? d < 0 : d > 0
  return <span style={{ fontSize: '12px', color: Math.abs(d) < 1 ? 'var(--ink3)' : good ? 'var(--teal, #1abc9c)' : 'var(--red, #c0392b)' }}>{d > 0 ? '+' : ''}{d.toFixed(0)}% vs previous 28 days</span>
}
const path = (u: string) => { try { const x = new URL(u); return x.pathname + x.search || '/' } catch { return u } }

export default function SeoPanel({ eventId }: { eventId: string }) {
  const [perf, setPerf] = useState<Perf | null>(null)
  const [audit, setAudit] = useState<Audit | null>(null)
  const [running, setRunning] = useState(false)
  const [open, setOpen] = useState<string | null>(null)

  useEffect(() => {
    let live = true
    fetch(`/api/events/website-admin/seo?event_id=${eventId}&mode=performance`).then(r => r.json()).then(d => { if (live) setPerf(d) }).catch(() => { if (live) setPerf({ connected: false, error: 'Could not load Search Console data.' }) })
    return () => { live = false }
  }, [eventId])

  function runAudit() {
    setRunning(true); setAudit(null)
    fetch(`/api/events/website-admin/seo?event_id=${eventId}&mode=audit`).then(r => r.json()).then(setAudit).catch(() => setAudit({ error: 'The audit failed to run.' })).finally(() => setRunning(false))
  }

  const tile = (label: string, v: string, delta: React.ReactNode) => (
    <Card padded><div style={{ fontSize: '12px', color: 'var(--ink3)' }}>{label}</div><div style={{ fontSize: '24px', fontWeight: 700, margin: '4px 0' }}>{v}</div>{delta}</Card>)
  const table = (title: string, rows: Row[] | undefined, isPage: boolean) => (
    <Card padded>
      <div style={{ fontWeight: 700, marginBottom: '8px' }}>{title}</div>
      {!rows?.length ? <div style={{ fontSize: '13px', color: 'var(--ink3)' }}>No data yet.</div> : (
        <table style={{ width: '100%', fontSize: '13px', borderCollapse: 'collapse' }}>
          <thead><tr style={{ textAlign: 'left', color: 'var(--ink3)' }}><th style={{ padding: '4px 0' }}>{isPage ? 'Page' : 'Search'}</th><th>Clicks</th><th>Impr.</th><th>CTR</th><th>Pos.</th></tr></thead>
          <tbody>{rows.map(r => <tr key={r.key} style={{ borderTop: '1px solid var(--line, #2a3a44)' }}>
            <td style={{ padding: '5px 8px 5px 0', maxWidth: '360px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{isPage ? path(r.key) : r.key}</td>
            <td>{n(r.clicks)}</td><td>{n(r.impressions)}</td><td>{pct(r.ctr)}</td><td>{r.position.toFixed(1)}</td></tr>)}</tbody>
        </table>)}
    </Card>)

  return (
    <div style={{ display: 'grid', gap: '16px', maxWidth: '1000px' }}>
      <SeoEditor eventId={eventId} />
      <Card padded>
        <div style={{ fontWeight: 700 }}>How the site performs in Google</div>
        <div style={{ fontSize: '13px', color: 'var(--ink3)', marginTop: '4px' }}>From Search Console{perf?.range ? `, ${perf.range.start} to ${perf.range.end} (Google reports about 2 days late)` : ''}. Read-only.</div>
      </Card>
      {!perf ? <Card padded>Loading…</Card>
        : !perf.connected ? <Card padded><strong>Search Console is not connected for this site.</strong><div style={{ fontSize: '13px', color: 'var(--ink3)', marginTop: '6px' }}>{perf.error ?? 'Add the connection first; see the Overview tab.'}</div></Card>
        : perf.error ? <Card padded><Badge color="red">error</Badge> <span style={{ fontSize: '13px' }}>{perf.error}</span></Card>
        : (<>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '12px' }}>
            {tile('Clicks from Google', n(perf.current!.clicks), change(perf.current!.clicks, perf.previous!.clicks))}
            {tile('Impressions (times shown)', n(perf.current!.impressions), change(perf.current!.impressions, perf.previous!.impressions))}
            {tile('Click-through rate', pct(perf.current!.ctr), change(perf.current!.ctr, perf.previous!.ctr))}
            {tile('Average position', perf.current!.position ? perf.current!.position.toFixed(1) : '—', change(perf.current!.position, perf.previous!.position, true))}
          </div>
          {table('Top searches', perf.queries, false)}
          {table('Top pages', perf.pages, true)}
        </>)}

      <Card padded>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '12px' }}>
          <div><div style={{ fontWeight: 700 }}>Page-by-page check</div>
            <div style={{ fontSize: '13px', color: 'var(--ink3)', marginTop: '4px' }}>Reads every page in the site&apos;s sitemap and lists titles, descriptions and headings that need attention. Takes up to a minute.</div></div>
          <Button variant="teal" onClick={runAudit} disabled={running}>{running ? 'Checking…' : audit ? 'Run again' : 'Run check'}</Button>
        </div>
        {audit?.error && <div style={{ marginTop: '10px', fontSize: '13px' }}><Badge color="red">error</Badge> {audit.error}</div>}
        {audit?.issues && (
          <div style={{ marginTop: '12px' }}>
            <div style={{ fontSize: '13px', color: 'var(--ink3)', marginBottom: '6px' }}>{audit.crawled} pages checked{audit.capped ? ' (limit reached; the sitemap has more)' : ''}.</div>
            {audit.issues.map(i => (
              <div key={i.key} style={{ borderTop: '1px solid var(--line, #2a3a44)', padding: '6px 0' }}>
                <div style={{ display: 'flex', gap: '10px', alignItems: 'center', fontSize: '13px', cursor: i.urls.length ? 'pointer' : 'default' }} onClick={() => i.urls.length && setOpen(open === i.key ? null : i.key)}>
                  <Badge color={i.urls.length === 0 ? 'teal' : 'amber'}>{i.urls.length === 0 ? 'ok' : i.urls.length}</Badge><span>{i.label}</span>
                </div>
                {open === i.key && <div style={{ fontSize: '12px', margin: '6px 0 2px 8px', color: 'var(--ink3)', lineHeight: 1.7, wordBreak: 'break-all' }}>{i.urls.slice(0, 60).map(u => <div key={u}>{u}</div>)}{i.urls.length > 60 && <div>…and {i.urls.length - 60} more</div>}</div>}
              </div>))}
          </div>)}
      </Card>
    </div>
  )
}
