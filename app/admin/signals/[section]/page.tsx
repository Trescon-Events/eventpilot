import { notFound } from 'next/navigation'
import PageHeader from '@/app/components/PageHeader'
import { requireSignals } from '@/app/lib/signals/access'
import { SECTIONS } from '@/app/lib/signals/types'
import SignalLog from '../SignalLog'

export default async function SignalSectionPage({ params }: { params: Promise<{ section: string }> }) {
  const { section } = await params
  const s = SECTIONS.find(x => x.key === section)
  if (!s) notFound()
  const { level } = await requireSignals()
  return (
    <>
      <PageHeader eyebrow="Signals" title={s.label} description={s.blurb} backHref="/admin/signals" backLabel="All sections" />
      <div style={{ padding: 24, maxWidth: 1000 }}><SignalLog section={s.key} canAdmin={level === 'admin'} /></div>
    </>
  )
}
