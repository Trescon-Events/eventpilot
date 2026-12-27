'use client'
import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { SECTIONS } from '@/app/lib/signals/types'

export default function SignalsNav({ isAdmin }: { isAdmin: boolean }) {
  const path = usePathname()
  const tabs = [{ href: '/admin/signals', label: 'Overview' }, ...SECTIONS.map(s => ({ href: `/admin/signals/${s.key}`, label: s.label })), ...(isAdmin ? [{ href: '/admin/signals/settings', label: 'Settings' }] : [])]
  return (
    <nav style={{ display: 'flex', gap: 4, flexWrap: 'wrap', padding: '10px 24px 0', borderBottom: '1px solid var(--border-light)', background: 'var(--card)' }} aria-label="Signals sections">
      {tabs.map(t => { const on = t.href === '/admin/signals' ? path === t.href : path.startsWith(t.href); return (
        <Link key={t.href} href={t.href} style={{ padding: '8px 12px', fontSize: 13, fontWeight: 700, textDecoration: 'none', color: on ? 'var(--teal-mid)' : 'var(--ink3)', borderBottom: on ? '2px solid var(--teal-mid)' : '2px solid transparent' }}>{t.label}</Link>) })}
    </nav>
  )
}
