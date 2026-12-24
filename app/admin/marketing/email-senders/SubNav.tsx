'use client'
import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { useLevel } from '@/app/lib/email-senders/useLevel'

const TABS: { href: string; label: string; exact?: boolean }[] = [
  { href: '/admin/marketing/email-senders', label: 'Overview', exact: true },
  { href: '/admin/marketing/email-senders/domains', label: 'Domains' },
  { href: '/admin/marketing/email-senders/mailboxes', label: 'Mailboxes' },
  { href: '/admin/marketing/email-senders/events', label: 'Events' },
  { href: '/admin/marketing/email-senders/warmup', label: 'Warmup' },
  { href: '/admin/marketing/email-senders/capacity', label: 'Capacity' },
  { href: '/admin/marketing/email-senders/renewals', label: 'Renewals' },
  { href: '/admin/marketing/email-senders/licences', label: 'Licences' },
  { href: '/admin/marketing/email-senders/tasks', label: 'Tasks' },
  { href: '/admin/marketing/email-senders/alerts', label: 'Alerts' },
  { href: '/admin/marketing/email-senders/changes', label: 'Changes' },
]
const DNSFIX: { href: string; label: string; exact?: boolean } = { href: '/admin/marketing/email-senders/dns-fixes', label: 'DNS fixes' }
const SETTINGS: { href: string; label: string; exact?: boolean } = { href: '/admin/marketing/email-senders/settings', label: 'Settings' }
export default function SubNav() {
  const path = usePathname()
  const level = useLevel()
  return (
    <div style={{ display: 'flex', gap: '4px', padding: '12px 24px 0', borderBottom: '1px solid var(--border, #e5e7eb)' }}>
      {(level === 'admin' ? [...TABS, DNSFIX, SETTINGS] : TABS).map(t => {
        const on = t.exact ? path === t.href : path.startsWith(t.href)
        return <Link key={t.href} href={t.href} style={{ padding: '8px 14px', fontWeight: on ? 700 : 500, color: on ? 'var(--teal)' : 'var(--ink3)', borderBottom: on ? '2px solid var(--teal)' : '2px solid transparent' }}>{t.label}</Link>
      })}
    </div>
  )
}
