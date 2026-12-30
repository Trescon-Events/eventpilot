'use client'
import { Search, BarChart3, Settings, Database, ClipboardList, Plus, Wrench, Users, Tags, Link2, Eraser, Coins, Target } from 'lucide-react'
import type { Abilities } from '@/app/lib/smart-data/roles'
import ModuleSidebar, { type SidebarGroup } from '@/app/components/ModuleSidebar'
import { MARKETING_COLOR } from '@/app/lib/registry/modules'

/* Left panel for Smart Data, in the Marketing area's layout. It only hides links; every page and API checks on the server. */
export default function SmartDataShell({ can, children }: { can: Abilities; children: React.ReactNode }) {
  const groups: SidebarGroup[] = [
    { label: 'Find', items: [{ label: 'Lookup', href: '/smart-data', icon: <Search size={16} /> }] },
    ...(can.request ? [{ label: 'Data requests', items: [{ label: 'Requests', href: '/smart-data/requests', icon: <ClipboardList size={16} /> }, { label: 'New request', href: '/smart-data/requests/new', icon: <Plus size={16} /> }] }] : []),
    ...(can.drt ? [{ label: 'Data Research Team', items: [{ label: 'Tools', href: '/smart-data/tools', icon: <Wrench size={16} /> }, { label: 'Records', href: '/smart-data/records', icon: <Users size={16} /> }] }] : []),
    ...(can.link ? [{ label: 'Events', items: [{ label: 'Events and targets', href: '/smart-data/event-targets', icon: <Target size={16} /> }] }] : []),
    ...(can.lead ? [{ label: 'Manage', items: [
      { label: 'Usage and cost', href: '/smart-data/usage', icon: <BarChart3 size={16} /> }, { label: 'Credits', href: '/admin/credits', icon: <Coins size={16} /> }, { label: 'Fields and values', href: '/smart-data/fields', icon: <Tags size={16} /> },
      { label: 'Clean-up', href: '/smart-data/clean-up', icon: <Eraser size={16} /> },
      { label: 'HubSpot fields', href: '/smart-data/hubspot-fields', icon: <Link2 size={16} /> }, { label: 'Settings', href: '/smart-data/settings', icon: <Settings size={16} /> },
    ] }] : []),
  ]
  return (
    <div style={{ display: 'flex', minHeight: '100vh', flexWrap: 'wrap' }}>
      <ModuleSidebar moduleLabel="Smart Data" moduleIcon={<Database size={17} />} moduleColor={MARKETING_COLOR} groups={groups} />
      <div style={{ flex: 1, minWidth: 'min(100%, 420px)' }}>{children}</div>
    </div>
  )
}
