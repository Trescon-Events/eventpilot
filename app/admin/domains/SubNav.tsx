'use client'
import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { useLevel } from '@/app/lib/email-senders/useLevel'

const TABS: { href: string; label: string; exact?: boolean }[] = [
  { href: '/admin/domains', label: 'All domains', exact: true },
  { href: '/admin/domains/onboarding', label: 'Onboarding' },
  { href: '/admin/domains/review', label: 'Renewal review' },
  { href: '/admin/domains/dns-fixes', label: 'DNS fixes' },
  { href: '/admin/domains/tasks', label: 'Tasks' },
]
const SETTINGS = { href: '/admin/domains/settings', label: 'Settings', exact: false }
export default function SubNav() {
  const path = usePathname()
  const level = useLevel('domains')
  return (
    <div style={{ display: 'flex', gap: '4px', padding: '12px 24px 0', borderBottom: '1px solid var(--border, #e5e7eb)', flexWrap: 'wrap' }}>
      {(level === 'admin' ? [...TABS, SETTINGS] : TABS).map(t => {
        const on = t.exact ? path === t.href : path.startsWith(t.href)
        return <Link key={t.href} href={t.href} style={{ padding: '8px 14px', fontSize: 13, fontWeight: on ? 800 : 600, color: on ? 'var(--teal)' : 'var(--ink3)', borderBottom: on ? '2px solid var(--teal)' : '2px solid transparent', textDecoration: 'none' }}>{t.label}</Link>
      })}
      <Link href="/admin/marketing/email-senders" style={{ marginLeft: 'auto', padding: '8px 14px', fontSize: 13, color: 'var(--ink3)', textDecoration: 'none' }}>Email Senders →</Link>
    </div>)
}
