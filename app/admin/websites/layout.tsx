import { redirect } from 'next/navigation'
import { getServerSession } from '@/app/lib/registry/access'
import WebsitesShell from '@/app/components/websites/WebsitesShell'

/* The shared left panel. Who may open what is decided by the layouts below it ([id], new, post-event) and by every API; the lists only show websites the person can open. */
export default async function WebsitesLayout({ children }: { children: React.ReactNode }) {
  if (!(await getServerSession())) redirect('/login')
  return <WebsitesShell>{children}</WebsitesShell>
}
