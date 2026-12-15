import PageHeader from '@/app/components/PageHeader'
import RequestView from './RequestView'

/* One payment request: details, files, approval trail, messages, and what this person can do next. */
export default async function RequestPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  return (
    <div style={{ minHeight: '100vh', background: 'var(--surface)', fontFamily: 'var(--font-manrope), sans-serif' }}>
      <PageHeader eyebrow="Finance Portal" title="Payment request" />
      <RequestView id={id} />
    </div>
  )
}
