'use client'
import { useEffect, useState, useSyncExternalStore } from 'react'
import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { Activity, Bell, CalendarDays, CheckSquare, Flame, Gauge, GitPullRequest, Globe, KeyRound, LayoutDashboard, List, Mail, Rocket, Settings, Wrench, CalendarCheck } from 'lucide-react'
import ModuleSidebar, { type SidebarGroup } from '@/app/components/ModuleSidebar'
import { MARKETING_COLOR } from '@/app/lib/registry/modules'
import { useLevel } from '@/app/lib/email-senders/useLevel'

/*
  One left-panel shell for the two Marketing modules (Email Senders and Domains). It replaces the old top tab bars:
  grouped sections, live count badges on the items that need a person (open alerts, open tasks), and a switcher at the
  top to hop between the two modules. The switcher only offers a module the person can open. Counts are a convenience;
  if a count cannot be loaded the item simply shows no badge. Every page and API still enforces access on the server.
*/
export type MarketingModule = 'email-senders' | 'domains'
const COLOR = MARKETING_COLOR
const ic = (I: React.ComponentType<{ size?: number }>) => <I size={16} />
const ES = '/admin/marketing/email-senders'

function useCount(url: string, pick: (j: Record<string, unknown>) => number, enabled: boolean) {
  const [n, setN] = useState<number | null>(null)
  const path = usePathname()
  useEffect(() => {
    if (!enabled) return
    let alive = true
    fetch(url).then(r => r.json()).then(j => { if (alive && !j.error) setN(pick(j)) }).catch(() => {})
    return () => { alive = false }
    // Re-count when the person moves between pages, so a ticked task or a closed alert shows straight away.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [url, enabled, path])
  return n && n > 0 ? n : undefined
}

/* True on a narrow screen (a phone or a small window), where a fixed 252px panel would squeeze the page: the panel then folds behind a Menu button. */
export function useNarrow() {
  return useSyncExternalStore(
    cb => { const m = window.matchMedia('(max-width: 900px)'); m.addEventListener('change', cb); return () => m.removeEventListener('change', cb) },
    () => window.matchMedia('(max-width: 900px)').matches,
    () => false,
  )
}

export default function MarketingShell({ module, children }: { module: MarketingModule; children: React.ReactNode }) {
  const esLevel = useLevel('email-senders'); const dLevel = useLevel('domains')
  const level = module === 'domains' ? dLevel : esLevel
  const admin = level === 'admin'
  const alerts = useCount('/api/marketing/email-senders/alerts', j => ((j.open as unknown[]) ?? []).length, module === 'email-senders')
  const tasks = useCount(`/api/marketing/email-senders/tasks?scope=${module === 'domains' ? 'domains' : 'email'}`, j => ((j.open as unknown[]) ?? []).length, true)
  const nav = (label: string, href: string, icon: React.ReactNode, count?: number) => ({ label, href, icon, count })

  const groups: SidebarGroup[] = module === 'email-senders' ? [
    { label: 'Monitor', items: [nav('Overview', ES, ic(LayoutDashboard)), nav('Alerts', `${ES}/alerts`, ic(Bell), alerts), nav('Tasks', `${ES}/tasks`, ic(CheckSquare), tasks)] },
    { label: 'Senders', items: [nav('Sending domains', `${ES}/domains`, ic(Globe)), nav('Mailboxes', `${ES}/mailboxes`, ic(Mail)), nav('Events', `${ES}/events`, ic(CalendarDays))] },
    { label: 'Deliverability', items: [nav('Warmup', `${ES}/warmup`, ic(Flame)), nav('Capacity', `${ES}/capacity`, ic(Gauge)), nav('Licences', `${ES}/licences`, ic(KeyRound))] },
    { label: 'Governance', items: [nav('Changes', `${ES}/changes`, ic(GitPullRequest)), ...(admin ? [nav('Settings', `${ES}/settings`, ic(Settings))] : [])] },
  ] : [
    { label: 'Portfolio', items: [nav('Overview', '/admin/domains', ic(LayoutDashboard)), nav('All domains', '/admin/domains/all', ic(List)), nav('Onboarding', '/admin/domains/onboarding', ic(Rocket))] },
    { label: 'Upkeep', items: [nav('Renewal review', '/admin/domains/review', ic(CalendarCheck)), ...(admin ? [nav('DNS fixes', '/admin/domains/dns-fixes', ic(Wrench))] : []), nav('Tasks', '/admin/domains/tasks', ic(CheckSquare), tasks)] },
    ...(admin ? [{ label: 'Admin', items: [nav('Settings', '/admin/domains/settings', ic(Settings))] }] : []),
  ]

  const pill = (label: string, href: string, on: boolean) => (
    <Link href={href} style={{ flex: 1, textAlign: 'center', padding: '7px 6px', borderRadius: 8, fontSize: 12.5, fontWeight: on ? 800 : 600, textDecoration: 'none', color: on ? COLOR : 'var(--ink3)', background: on ? `${COLOR}1F` : 'transparent' }}>{label}</Link>
  )
  const switcher = (
    <div style={{ display: 'flex', gap: 4, margin: '12px 12px 0', padding: 3, borderRadius: 10, background: 'var(--border-light)' }}>
      {(module === 'email-senders' || esLevel) && pill('Email Senders', ES, module === 'email-senders')}
      {(module === 'domains' || dLevel) && pill('Domains', '/admin/domains', module === 'domains')}
    </div>
  )
  const narrow = useNarrow(); const [menu, setMenu] = useState(false); const here = usePathname()
  const [lastPath, setLastPath] = useState(here)
  if (here !== lastPath) { setLastPath(here); setMenu(false) }
  const sidebar = (
      <ModuleSidebar moduleLabel={module === 'domains' ? 'Domains' : 'Email Senders'} moduleIcon={module === 'domains' ? <Globe size={17} /> : <Activity size={17} />} moduleColor={COLOR} groups={groups} extraTop={switcher} />
  )
  if (narrow) return (
    <div>
      <button onClick={() => setMenu(m => !m)} style={{ width: '100%', textAlign: 'left', padding: '12px 16px', border: 0, borderBottom: '1px solid var(--border-light, #e5e7eb)', background: 'var(--sidebar-bg)', color: 'var(--ink)', fontWeight: 800, fontSize: 14, cursor: 'pointer' }}>
        {menu ? '✕ Close menu' : `☰ ${module === 'domains' ? 'Domains' : 'Email Senders'} menu`}
      </button>
      {menu && <div style={{ display: 'flex' }}>{sidebar}</div>}
      <div style={{ minWidth: 0 }}>{children}</div>
    </div>
  )
  return (
    <div style={{ display: 'flex', minHeight: '100vh' }}>
      {sidebar}
      <div style={{ flex: 1, minWidth: 0 }}>{children}</div>
    </div>
  )
}
