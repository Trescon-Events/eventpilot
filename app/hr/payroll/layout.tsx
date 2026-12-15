import { redirect } from 'next/navigation'
import { getServerSession } from '@/app/lib/registry/access'
import { hasSalaryAccess } from '@/app/lib/finance/salary-access'

/* Salary and payroll: Board members and people the Board has added by name, nobody else
   (app/lib/finance/salary-access.ts). Checked in the database on every page load. */
export default async function SalaryAreaLayout({ children }: { children: React.ReactNode }) {
  const session = await getServerSession()
  if (!session) redirect('/login')
  if (!(await hasSalaryAccess(session.sid))) redirect('/no-access?tool=salary')
  return <>{children}</>
}
