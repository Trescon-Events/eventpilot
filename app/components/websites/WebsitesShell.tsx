'use client'
import { useState, useSyncExternalStore } from 'react'
import Link from 'next/link'
import { usePathname, useRouter } from 'next/navigation'
import { Activity, Archive, BarChart3, Bell, ClipboardCheck, Code2, Globe, History, LayoutDashboard, List, ListChecks, Mail, Megaphone, PanelTop, Rocket, Search, ShieldCheck, TextCursorInput } from 'lucide-react'
import ModuleSidebar, { type SidebarGroup } from '@/app/components/ModuleSidebar'
import { Select } from '@/app/components/ui'
import { WEBSITES_COLOR } from '@/app/lib/registry/modules'
import { SITE_SECTIONS, siteFromPath, type SectionSlug } from './sections'
import { useBreadcrumbLabel } from '@/app/lib/nav/breadcrumb-labels'
import { useSites } from './useSites'

/* The left panel of the Websites module, in the same style as Marketing (MarketingShell). Two states: all websites, and one website (its own pages plus a picker to hop to another one).
   Counts show what waits for a person. Every page and API still enforces access on the server. */
const ROOT = '/admin/websites'
const ic = (I: React.ComponentType<{ size?: number }>) => <I size={16} />
const ICON: Record<SectionSlug, React.ReactNode> = { changes: ic(ListChecks), 'traffic-alerts': ic(Bell), 'daily-summary': ic(Mail), 'content-check': ic(ClipboardCheck), seo: ic(Search), forms: ic(TextCursorInput), banners: ic(PanelTop), tracking: ic(BarChart3), ads: ic(Megaphone), access: ic(ShieldCheck), 'code-access': ic(Code2), activity: ic(Activity), history: ic(History) }

function useNarrow() {
  return useSyncExternalStore(
    cb => { const m = window.matchMedia('(max-width: 900px)'); m.addEventListener('change', cb); return () => m.removeEventListener('change', cb) },
    () => window.matchMedia('(max-width: 900px)').matches,
    () => false,
  )
}

export default function WebsitesShell({ children }: { children: React.ReactNode }) {
  const path = usePathname(), router = useRouter(), narrow = useNarrow(), { data } = useSites()
  const [menu, setMenu] = useState(false); const [last, setLast] = useState(path)
  if (path !== last) { setLast(path); setMenu(false) }
  const at = siteFromPath(path), site = at ? data?.sites.find(s => s.anchorId === at.id) : undefined
  useBreadcrumbLabel(at?.id ?? '', site?.title)
  const count = (n: number | undefined) => (n ? n : undefined)

  const groups: SidebarGroup[] = at ? (['Monitor', 'Website', 'Governance'] as const).map(g => ({ label: g, items: [
    ...(g === 'Monitor' ? [{ label: 'Overview', href: `${ROOT}/${at.id}`, icon: ic(LayoutDashboard), count: count((site?.waiting ?? 0) + (site?.failing.length ?? 0)) }] : []),
    ...SITE_SECTIONS.filter(s => s.group === g && (s.slug !== 'forms' || !site || site.series)).map(s => ({ label: s.label, href: `${ROOT}/${at.id}/${s.slug}`, icon: ICON[s.slug] })),
  ] })) : [
    { label: 'Portfolio', items: [{ label: 'Overview', href: ROOT, icon: ic(LayoutDashboard) }, { label: 'All websites', href: `${ROOT}/all`, icon: ic(List), count: count(data?.sites.filter(s => !s.archived).length) }] },
    { label: 'Editions', items: [{ label: 'Set up a website', href: `${ROOT}/new`, icon: ic(Rocket), count: count((data?.setupWaiting ?? 0) + (data?.sites.filter(s => s.setup && !s.archived).length ?? 0)) }, { label: 'Post-event', href: `${ROOT}/post-event`, icon: ic(Archive), count: count(data?.sites.filter(s => s.toArchive).length) }] },
  ]
  const top = at && (
    <div style={{ display: 'grid', gap: 8, margin: '12px 12px 0' }}>
      <Link href={ROOT} style={{ fontSize: 12.5, fontWeight: 700, color: 'var(--ink3)', textDecoration: 'none' }}>← All websites</Link>
      {(data?.sites.length ?? 0) > 1 && <Select aria-label="Switch website" value={at.id} onChange={e => router.push(`${ROOT}/${e.target.value}${at.slug ? `/${at.slug}` : ''}`)}>
        {data!.sites.map(s => <option key={s.anchorId} value={s.anchorId}>{s.title}</option>)}</Select>}
    </div>)
  const label = at ? site?.title ?? 'Website' : 'Websites'
  const sidebar = <ModuleSidebar moduleLabel={label} moduleIcon={<Globe size={17} />} moduleColor={WEBSITES_COLOR} groups={groups} extraTop={top} />
  // One structure for both widths: the page stays in the same place, so turning a tablet or resizing the window never empties a half-filled form.
  return (
    <div style={narrow ? undefined : { display: 'flex', minHeight: '100vh' }}>
      {narrow && <button onClick={() => setMenu(m => !m)} aria-expanded={menu} style={{ width: '100%', textAlign: 'left', padding: '12px 16px', border: 0, borderBottom: '1px solid var(--border-light)', background: 'var(--sidebar-bg)', color: 'var(--ink)', fontWeight: 700, fontSize: 14, cursor: 'pointer' }}>{menu ? '✕ Close menu' : `☰ ${label} menu`}</button>}
      {(!narrow || menu) && <div style={{ display: 'flex' }}>{sidebar}</div>}
      <div style={{ flex: 1, minWidth: 0 }}>{children}</div>
    </div>)
}
