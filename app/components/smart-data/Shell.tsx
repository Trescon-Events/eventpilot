'use client'
import { Search, BarChart3, Settings, Database } from 'lucide-react'
import ModuleSidebar, { type SidebarGroup } from '@/app/components/ModuleSidebar'
import { MARKETING_COLOR } from '@/app/lib/registry/modules'

/* Left panel for Smart Data, in the Marketing area's layout. It only hides links; every page and API checks on the server. */
export default function SmartDataShell({ lead, children }: { lead: boolean; children: React.ReactNode }) {
  const groups: SidebarGroup[] = [
    { label: 'Find', items: [{ label: 'Lookup', href: '/smart-data', icon: <Search size={16} /> }] },
    ...(lead ? [{ label: 'Manage', items: [{ label: 'Usage and cost', href: '/smart-data/usage', icon: <BarChart3 size={16} /> }, { label: 'Settings', href: '/smart-data/settings', icon: <Settings size={16} /> }] }] : []),
  ]
  return (
    <div style={{ display: 'flex', minHeight: '100vh', flexWrap: 'wrap' }}>
      <ModuleSidebar moduleLabel="Smart Data" moduleIcon={<Database size={17} />} moduleColor={MARKETING_COLOR} groups={groups} />
      <div style={{ flex: 1, minWidth: 'min(100%, 420px)' }}>{children}</div>
    </div>
  )
}
