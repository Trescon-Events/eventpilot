import PageHeader from '@/app/components/PageHeader'
import RequestForm from './RequestForm'

/* New payment request or reimbursement. `?edit=<id>` edits a draft or a request that was sent back. */
export default function NewRequestPage() {
  return (
    <div style={{ minHeight: '100vh', background: 'var(--surface)', fontFamily: 'var(--font-manrope), sans-serif' }}>
      <PageHeader eyebrow="Finance Portal" title="New request" />
      <RequestForm />
    </div>
  )
}
