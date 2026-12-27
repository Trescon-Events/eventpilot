import { requireDomains } from '@/app/lib/email-senders/access'
import MarketingShell from '@/app/components/marketing/MarketingShell'

/* Real gate for Domains: platform admins, or anyone granted a tier in Domains > Settings. (Transitionally, an Email Senders tier carries over: see getDomainsLevel.) */
export default async function DomainsLayout({ children }: { children: React.ReactNode }) {
  await requireDomains()
  return <MarketingShell module="domains">{children}</MarketingShell>
}
