import { redirect } from 'next/navigation'
import { getServerSession } from '@/app/lib/registry/access'

/* Email Senders is admin-only in Phase 1 (Fouzan and Madhu are admins). Viewer / Owner / Approver roles arrive with the change-request phase. Re-checked on the server for every page and API call. */
export async function requireEmailSendersAdmin() {
  const session = await getServerSession()
  if (!session) redirect('/login')
  if (!session.adm || session.vt) redirect('/no-access?tool=email-senders')
  return session
}
