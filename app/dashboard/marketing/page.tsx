'use client'

import Link from 'next/link'
import PageHeader from '@/app/components/PageHeader'
import { useNavData } from '@/app/lib/nav/NavDataContext'
import { useLevel } from '@/app/lib/email-senders/useLevel'

/* Marketing hub: the home for every marketing tool: Email Senders and Domains, two separate modules with their own access. Each tile appears only if the person can open that module. */
const TOOLS = [
  { key: 'email-senders', href: '/admin/marketing/email-senders', title: 'Email Senders', description: 'Every domain and mailbox we send email from: health checks, warmup, which sender serves which event, and approvals for changes.' },
  { key: 'domains', href: '/admin/domains', title: 'Domains', description: 'Every domain we own: expiry and renewals, DNS fixes, and step-by-step onboarding of a new domain. Email Senders uses these domains.' },
]
export default function MarketingHub() {
  const { sidebarKeys } = useNavData()
  const esLevel = useLevel('email-senders'); const dLevel = useLevel('domains')
  const tools = TOOLS.filter(t => (t.key === 'domains' ? dLevel : esLevel))
  return (
    <div style={{ maxWidth: '1100px', margin: '0 auto', padding: '8px 32px 48px' }}>
      <PageHeader eyebrow="Marketing" title="Marketing" description="The tools behind our email marketing and outreach." />
      {sidebarKeys === null ? null : tools.length === 0 ? <div style={{ color: 'var(--ink3)' }}>No marketing tools are available to you yet.</div> : (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(280px, 1fr))', gap: '12px' }}>
          {tools.map(t => (
            <Link key={t.key} href={t.href} style={{ textDecoration: 'none' }}>
              <div style={{ padding: '14px 16px', borderRadius: '10px', border: '1px solid var(--border)', background: 'var(--card)', height: '100%' }}>
                <div style={{ fontSize: '14px', fontWeight: 800, color: 'var(--ink)' }}>{t.title}</div>
                <div style={{ fontSize: '12.5px', color: 'var(--ink3)', marginTop: '3px', lineHeight: 1.5 }}>{t.description}</div>
              </div>
            </Link>
          ))}
        </div>
      )}
    </div>
  )
}
