import { requireEmailSenders } from '@/app/lib/email-senders/access'
import MarketingShell from '@/app/components/marketing/MarketingShell'

/* Real gate for Email Senders: platform admins, or anyone granted a tier in Settings > Access. */
export default async function EmailSendersLayout({ children }: { children: React.ReactNode }) {
  await requireEmailSenders()
  return <MarketingShell module="email-senders">{children}</MarketingShell>
}
