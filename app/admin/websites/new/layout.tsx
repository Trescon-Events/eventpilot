import { redirect } from 'next/navigation'
import { getServerSession } from '@/app/lib/registry/access'
import { canOpenSetup } from '@/app/lib/website-admin/series-access'

/* Real gate for "Set up a website": anyone who may use Website Admin, and the approvers of a series page. */
export default async function WebsiteSetupLayout({ children }: { children: React.ReactNode }) {
  const session = await getServerSession()
  if (!session) redirect('/login')
  if (!(await canOpenSetup(session))) redirect('/no-access?tool=website-admin')
  return <>{children}</>
}
