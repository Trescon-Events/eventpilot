import PageHeader from '@/app/components/PageHeader'

/* Temporary landing page while the Finance Portal is rebuilt (docs/build_suggestions/finance-portal.md).
   The old overview read payroll totals; salary and payroll now live in the restricted HR area (/hr/salary,
   /hr/payroll) and must never be reachable from /finance. Replaced by the real Overview in Release 1a. */
export default function FinanceOverviewPage() {
  return (
    <div style={{ minHeight: '100vh', background: 'var(--surface)', fontFamily: 'var(--font-manrope), sans-serif' }}>
      <PageHeader eyebrow="Finance Portal" title="Overview" />
      <div style={{ maxWidth: 720, margin: '0 auto', padding: 24, color: 'var(--ink3)', fontSize: 14, lineHeight: 1.6 }}>
        The Finance Portal is being rebuilt: payment requests, approvals, payment runs and subscriptions.
        Salary and payroll have moved to the restricted HR area.
      </div>
    </div>
  )
}
