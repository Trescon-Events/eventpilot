'use client'
import { useState } from 'react'
import Link from 'next/link'
import { Badge, Button, Card, Toast } from '@/app/components/ui'
import ConfirmDialog from '@/app/components/websites/ConfirmDialog'
import PageHeader from '@/app/components/PageHeader'
import { niceDate } from '@/app/components/websites/Attention'
import { useSites, type SiteListRow } from '@/app/components/websites/useSites'

/* Every website the person may open, with search and filters. Approvers also correct, retire and re-activate websites of a series here. */
const FILTERS = [['active', 'Active'], ['attention', 'Needs attention'], ['archived', 'Archived'], ['all', 'All']] as const
const td: React.CSSProperties = { padding: 8 }
export default function AllWebsites() {
  const { data, err, refresh } = useSites()
  const [retiring, setRetiring] = useState<SiteListRow | null>(null); const [busy, setBusy] = useState(false); const [toast, setToast] = useState<{ text: string; type: 'success' | 'error' } | null>(null)
  async function change(s: SiteListRow, action: 'archive' | 'reopen') {
    setRetiring(null); setBusy(true)
    const r = await fetch('/api/events/website-admin/new-website', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ series: s.edition!.series, action, event_id: s.anchorId }) }).catch(() => null), x = await r?.json().catch(() => null)
    setBusy(false); setToast({ text: r?.ok ? x?.message ?? 'Done.' : x?.error ?? 'That did not work. Try again.', type: r?.ok ? 'success' : 'error' }); refresh()
  }
  const [only, setOnly] = useState<(typeof FILTERS)[number][0]>('active'); const [q, setQ] = useState('')
  const need = (s: { waiting: number; failing: string[]; toArchive: boolean; setup: unknown }) => s.waiting > 0 || s.failing.length > 0 || s.toArchive || !!s.setup
  const rows = (data?.sites ?? []).filter(s => (only === 'all' || (only === 'archived' ? s.archived : !s.archived && (only === 'active' || need(s)))) && `${s.title} ${s.siteUrl} ${s.currentEventName}`.toLowerCase().includes(q.trim().toLowerCase()))
  return (
    <div style={{ padding: 24, maxWidth: 1150 }}>
      <PageHeader eyebrow="Websites" title="All websites" description="Every website you can open, the event it serves now, and what waits for a person." />
      <Toast message={toast?.text ?? null} type={toast?.type} onClose={() => setToast(null)} />
      {retiring && <ConfirmDialog title={`Retire ${retiring.title}?`} effects={['It leaves the daily email, and its checks stop.', 'EventPilot no longer manages its cookie banner and Google settings.', 'The website itself stays online. You can make it active again here.']} note="Only for a website that gets no next edition. When an edition is over and the next one follows, use Post-event instead." action="Retire it" onConfirm={() => void change(retiring, 'archive')} onCancel={() => setRetiring(null)} />}
      <div style={{ marginTop: 16 }}><Card padded>
        {err || !data ? err || 'Loading…' : <>
          <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap', marginBottom: 8 }}>
            {FILTERS.map(([k, label]) => <button key={k} onClick={() => setOnly(k)} aria-pressed={only === k} style={{ padding: '4px 10px', borderRadius: 14, border: '1px solid var(--border)', background: only === k ? 'var(--teal)' : 'transparent', color: only === k ? 'var(--card)' : 'inherit', fontSize: 12.5, fontWeight: 700, cursor: 'pointer' }}>{label}</button>)}
            <input className="tfield" value={q} onChange={e => setQ(e.target.value)} placeholder="Search" aria-label="Search websites" style={{ marginLeft: 'auto', flex: '0 1 240px' }} />
          </div>
          <div style={{ overflowX: 'auto' }}><table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
            <thead><tr style={{ textAlign: 'left', color: 'var(--ink3)' }}>{['Website', 'Current edition', 'Event date', 'Status', ''].map(h => <th key={h} style={td}>{h}</th>)}</tr></thead>
            <tbody>{rows.map(s => <tr key={s.anchorId} style={{ borderTop: '1px solid var(--border-light)' }}>
              <td style={td}><Link href={`/admin/websites/${s.anchorId}`} style={{ fontWeight: 700, color: 'var(--teal)' }}>{s.title}</Link><div style={{ color: 'var(--ink3)' }}>{s.siteUrl?.replace(/^https?:\/\//, '')}</div></td>
              <td style={td}>{s.seriesHome ? 'All editions' : s.currentEventName ?? 'not set'}</td><td style={{ ...td, whiteSpace: 'nowrap' }}>{s.seriesHome ? '' : niceDate(s.currentEventDate)}</td>
              <td style={td}><span style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>{s.archived ? <Badge color="grey">archived</Badge> : !need(s) ? <Badge color="teal">nothing to do</Badge> : <>{s.setup && <Badge color="amber">setup not finished</Badge>}{s.failing.length > 0 && <Badge color="red">{s.failing.length} failed</Badge>}{s.waiting > 0 && <Badge color="amber">{s.waiting} to approve</Badge>}{s.toArchive && <Badge color="amber">event finished</Badge>}</>}</span></td>
              <td style={{ ...td, textAlign: 'right' }}>{s.edition && !s.seriesHome && (s.role === 'admin' || s.role === 'approver') && <span style={{ display: 'flex', gap: 6, flexWrap: 'wrap', justifyContent: 'flex-end' }}>
                {s.archived ? <Button variant="ghost" disabled={busy} onClick={() => void change(s, 'reopen')}>Make active again</Button> : <><Button variant="ghost" href={`/admin/websites/new?event=${s.anchorId}`}>{s.setup ? 'Continue the setup' : 'Correct'}</Button>{!s.setup && <Button variant="ghost" disabled={busy} onClick={() => setRetiring(s)}>Retire</Button>}</>}</span>}</td>
            </tr>)}</tbody>
          </table></div>
          {rows.length === 0 && <div style={{ fontSize: 13, color: 'var(--ink3)', padding: 8 }}>No websites match.</div>}
        </>}
      </Card></div>
    </div>)
}
