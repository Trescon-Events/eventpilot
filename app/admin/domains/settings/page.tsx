'use client'

import PageHeader from '@/app/components/PageHeader'
import AccessTab from '@/app/components/AccessTab'
import ThresholdsCard from '../ThresholdsCard'
import ReviewersCard from '../ReviewersCard'
import ConnectionsCard from '../ConnectionsCard'

/* Domains settings: who can use the module (the same user/admin tiers as every module), the monthly renewal reviewers, and the expiry and DNS alert thresholds. */
export default function DomainsSettingsPage() {
  return (
    <div style={{ padding: '24px', maxWidth: '900px' }}>
      <PageHeader eyebrow="Marketing · Domains" title="Settings" description="Who can use Domains, who reviews renewals each month, and when alerts fire." />
      <div style={{ fontSize: '13px', color: 'var(--ink3)', margin: '16px 0 12px' }}>
        <b>User</b>: sees every domain, edits records, takes part in the renewal review and runs checks. <b>Admin</b>: also applies DNS fixes, decides Stop or Keep on a domain, switches automatic fixing on, connects GoDaddy and Cloudflare, and grants access here.
      </div>
      <AccessTab moduleKey="domains" moduleLabel="Domains" />
      <div style={{ marginTop: 16 }}><ConnectionsCard /></div>
      <div style={{ marginTop: 16 }}><ReviewersCard /></div>
      <div style={{ marginTop: 16 }}><ThresholdsCard /></div>
    </div>
  )
}
