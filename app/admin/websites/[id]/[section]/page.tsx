'use client'
import { use } from 'react'
import { notFound } from 'next/navigation'
import { Card } from '@/app/components/ui'
import PageHeader from '@/app/components/PageHeader'
import { sectionBySlug } from '@/app/components/websites/sections'
import AdsPanel from '../AdsPanel'
import BannersPanel from '../BannersPanel'
import ChangesPanel from '../ChangesPanel'
import CodeAccessPanel from '../CodeAccessPanel'
import ContentCheck from '../ContentCheck'
import CookieBannerPanel from '../CookieBannerPanel'
import DailySummaryPanel from '../DailySummaryPanel'
import FormsPanel from '../FormsPanel'
import Governance from '../Governance'
import SeoPanel from '../SeoPanel'
import TrackingPanel from '../TrackingPanel'
import VisitAlertsPanel from '../VisitAlertsPanel'
import CodeCard from '@/app/components/websites/CodeCard'
import { codeSeries } from '@/app/lib/website-admin/website-code'
import { hasSharedBanner } from '@/app/lib/website-admin/site-setup'
import { useOverview } from '../useOverview'

/* One tool of one website, each at its own address so it can be linked and the browser's Back button works. */
export default function SiteSection({ params }: { params: Promise<{ id: string; section: string }> }) {
  const { id, section } = use(params), s = sectionBySlug(section), { ov, err } = useOverview(id)
  if (!s) notFound()
  const body = () => {
    switch (s.slug) {
      case 'changes': return <ChangesPanel eventId={id} />
      case 'seo': return <SeoPanel eventId={id} />
      case 'forms': return <FormsPanel eventId={id} />
      // A website on a series domain has the shared cookie banner; announcement bars and pop-ups need a website of its own that EventPilot can publish to.
      case 'banners': return hasSharedBanner(ov?.site?.live_url) ? <CookieBannerPanel eventId={id} siteUrl={ov!.site!.live_url!} /> : <BannersPanel eventId={id} />
      case 'ads': return <AdsPanel eventId={id} siteUrl={ov?.site?.live_url ?? 'https://example.com'} />
      case 'tracking': return <TrackingPanel eventId={id} />
      case 'traffic-alerts': return <VisitAlertsPanel eventId={id} />
      case 'daily-summary': return <DailySummaryPanel eventId={id} />
      case 'content-check': return <ContentCheck eventId={id} />
      case 'code-access': return codeSeries(ov?.site?.live_url) ? <CodeCard eventId={id} /> : <CodeAccessPanel eventId={id} />
      case 'access': case 'activity': case 'history': return <Governance eventId={id} mayManage={ov?.role === 'admin' || ov?.role === 'approver'} show={s.slug} />
    }
  }
  return (
    <div style={{ padding: 24, maxWidth: 1100 }}>
      <PageHeader eyebrow={ov?.title ? `Websites · ${ov.title}` : 'Websites'} title={s.label} description={s.help} />
      <div style={{ marginTop: 16 }}>{err ? <Card padded>{err}</Card> : !ov ? <Card padded>Loading…</Card> : body()}</div>
    </div>)
}
