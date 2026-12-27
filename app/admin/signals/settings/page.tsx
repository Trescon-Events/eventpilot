import PageHeader from '@/app/components/PageHeader'
import { requireSignals } from '@/app/lib/signals/access'
import SettingsPanel from './SettingsPanel'

export default async function SignalsSettingsPage() {
  await requireSignals('admin')
  return (
    <>
      <PageHeader eyebrow="Signals" title="Settings" description="Who runs this module, who is accountable for each section, which automatic playbooks are on, and the mailbox it reads." backHref="/admin/signals" backLabel="Overview" />
      <div style={{ padding: 24, maxWidth: 1000 }}><SettingsPanel /></div>
    </>
  )
}
