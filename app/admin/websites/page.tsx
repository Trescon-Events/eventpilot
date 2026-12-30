'use client'
import { useEffect, useState } from 'react'
import Link from 'next/link'
import { Card, Badge, Button } from '@/app/components/ui'
import PageHeader from '@/app/components/PageHeader'

/* Websites: every site run through EventPilot, each pointing at the event workspace it currently serves. A website is not part of any one edition: it keeps its history, versions and connections when the next edition takes over. */
type Row = { anchorId: string; siteUrl: string | null; status: string | null; role: string; currentEventId: string; currentEventName: string | null; currentEventDate: string | null; siteName: string | null }

export default function WebsitesPage() {
  const [rows, setRows] = useState<Row[] | null>(null)
  const [err, setErr] = useState('')
  useEffect(() => {
    let alive = true
    fetch('/api/events/website-admin/sites').then(r => r.json()).then(d => { if (!alive) return; if (d.error) setErr(d.error); else setRows(d.sites ?? []) }).catch(() => { if (alive) setErr('Could not load.') })
    return () => { alive = false }
  }, [])
  return (
    <div style={{ padding: '24px', maxWidth: '1000px' }}>
      <PageHeader eyebrow="Websites" title="Websites" description="Each website is managed here, outside any one event workspace, and points at the edition it currently serves. SEO, banners, tracking, alerts and the daily summary live inside each website." />
      <div style={{ marginTop: '16px' }}><Button variant="teal" href="/admin/websites/new">Set up a website</Button></div>
      <div style={{ display: 'grid', gap: '12px', marginTop: '16px' }}>
        {err && <Card padded>{err}</Card>}
        {!rows && !err && <Card padded>Loading…</Card>}
        {rows?.length === 0 && <Card padded>No websites you can open yet. An admin registers a website under an event&apos;s Integrations, and grants access under Settings.</Card>}
        {rows?.map(r => (
          <Card padded key={r.anchorId}>
              <div style={{ display: 'flex', gap: '10px', alignItems: 'center', flexWrap: 'wrap' }}>
                {r.siteUrl ? <a href={r.siteUrl} target="_blank" rel="noopener noreferrer" style={{ fontWeight: 700, color: 'var(--teal)' }}>{r.siteUrl.replace(/^https?:\/\//, '')} ↗</a> : <span style={{ fontWeight: 700 }}>{r.siteName ?? 'Website'}</span>}
                {r.status && <Badge color={r.status === 'live' ? 'teal' : 'amber'}>{r.status}</Badge>}
                <div style={{ flex: 1 }} />
                <span style={{ fontSize: '12px', color: 'var(--ink3)' }}>your access: {r.role}</span>
                <Link href={`/admin/websites/${r.anchorId}`}><Button variant="teal">Manage</Button></Link>
              </div>
              <div style={{ fontSize: '13px', color: 'var(--ink3)', marginTop: '4px' }}>Current edition: <b>{r.currentEventName ?? 'not set'}</b>{r.currentEventDate ? ` · ${r.currentEventDate.slice(0, 10)}` : ''}</div>
            </Card>))}
      </div>
    </div>
  )
}
