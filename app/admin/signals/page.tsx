import PageHeader from '@/app/components/PageHeader'
import { requireSignals } from '@/app/lib/signals/access'
import SignalLog from './SignalLog'

export default async function SignalsOverviewPage() {
  const { level } = await requireSignals()
  return (
    <>
      <PageHeader eyebrow="Admin" title="Signals" description="Notices from Google, Cloudflare, GitHub, HubSpot and other services, read from the shared mailbox. Most are handled automatically. Only the ones that need a person are assigned to the owner of their section." />
      <div style={{ padding: 24, maxWidth: 1000 }}><SignalLog canAdmin={level === 'admin'} /></div>
    </>
  )
}
