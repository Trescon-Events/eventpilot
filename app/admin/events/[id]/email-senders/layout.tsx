import { requireEmailSendersAdmin } from '@/app/lib/email-senders/access'

/* Real gate for the event's Email Senders section (Phase 1: platform admins only). */
export default async function EventEmailSendersLayout({ children }: { children: React.ReactNode }) {
  await requireEmailSendersAdmin()
  return <>{children}</>
}
