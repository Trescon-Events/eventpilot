import { requireEmailSenders } from '@/app/lib/email-senders/access'

/* Real gate for the event's Email Senders section: platform admins, or anyone granted a tier in Settings > Access. */
export default async function EventEmailSendersLayout({ children }: { children: React.ReactNode }) {
  await requireEmailSenders()
  return <>{children}</>
}
