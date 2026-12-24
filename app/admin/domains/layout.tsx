import { requireDomains } from '@/app/lib/email-senders/access'
import SubNav from './SubNav'

/* Real gate for Domains: platform admins, or anyone granted a tier in Domains > Settings. (Transitionally, an Email Senders tier carries over: see getDomainsLevel.) */
export default async function DomainsLayout({ children }: { children: React.ReactNode }) {
  await requireDomains()
  return (<div><SubNav />{children}</div>)
}
