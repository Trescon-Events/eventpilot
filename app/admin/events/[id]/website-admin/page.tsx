'use client'
import { use, useEffect, useState } from 'react'
import Link from 'next/link'
import { Card, Badge, Button } from '@/app/components/ui'
import PageHeader from '@/app/components/PageHeader'

/* The Website card inside an event workspace. The website itself is managed under Websites (outside any one edition); this page only says which website this event belongs to and whether it is the current edition. */
type Info = null | { anchorId: string; siteUrl: string | null; currentEventName: string | null; isCurrent: boolean; canOpen: boolean }

export default function EventWebsiteLink({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params)
  const [info, setInfo] = useState<Info | undefined>(undefined)
  useEffect(() => {
    let alive = true
    fetch(`/api/events/website-admin/for-event?event_id=${id}`).then(r => r.json()).then(d => { if (alive) setInfo(d.site ?? null) }).catch(() => { if (alive) setInfo(null) })
    return () => { alive = false }
  }, [id])
  return (
    <div style={{ padding: '24px', maxWidth: '800px' }}>
      <PageHeader eyebrow="Website" title="Website" description="The website is managed outside any one event workspace so its history and settings carry over from one edition to the next." />
      <div style={{ marginTop: '16px' }}>
        <Card padded>
          {info === undefined ? 'Loading…' : info === null ? (
            <div>This event has no website registered. An admin registers one under the event&apos;s Integrations.</div>
          ) : (
            <div style={{ display: 'grid', gap: '10px' }}>
              <div style={{ fontWeight: 700 }}>{info.siteUrl ? <a href={info.siteUrl} target="_blank" rel="noopener noreferrer" style={{ color: 'var(--teal)' }}>{info.siteUrl.replace(/^https?:\/\//, '')} ↗</a> : 'Website'}</div>
              <div style={{ fontSize: '13px' }}>
                {info.isCurrent ? <><Badge color="teal">current edition</Badge> This event is the edition the website serves now.</>
                  : <><Badge color="amber">not the current edition</Badge> The website now serves <b>{info.currentEventName ?? 'another event'}</b>; text for the site uses that edition&apos;s reference documents.</>}
              </div>
              <div>{info.canOpen ? <Link href={`/admin/websites/${info.anchorId}`}><Button variant="teal">Open the website</Button></Link> : <span style={{ fontSize: '12px', color: 'var(--ink3)' }}>You do not have access to manage this website.</span>}</div>
            </div>)}
        </Card>
      </div>
    </div>
  )
}
