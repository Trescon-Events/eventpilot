import { redirect } from 'next/navigation'
import { getServerSession } from '@/app/lib/registry/access'
import { websiteRole } from '@/app/lib/website-admin/access'

/* Real gate for Website Admin: platform admin, this event's approvers, or anyone granted the 'website-admin' module (Settings > Access of this module). */
export default async function WebsiteAdminLayout({ children, params }: { children: React.ReactNode; params: Promise<{ id: string }> }) {
  const session = await getServerSession()
  if (!session) redirect('/login')
  const { id: eventId } = await params
  if (!(await websiteRole(session, eventId))) redirect('/no-access?tool=website-admin')
  return <>{children}</>
}
