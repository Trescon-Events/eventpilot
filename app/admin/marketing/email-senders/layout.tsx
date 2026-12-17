import { requireEmailSendersAdmin } from '@/app/lib/email-senders/access'
import SubNav from './SubNav'

/* Real gate for Email Senders (Phase 1: platform admins only). */
export default async function EmailSendersLayout({ children }: { children: React.ReactNode }) {
  await requireEmailSendersAdmin()
  return (<div><SubNav />{children}</div>)
}
