import { requireSmartDataPage } from '@/app/lib/smart-data/access'
import SmartDataShell from '@/app/components/smart-data/Shell'

export default async function SmartDataLayout({ children }: { children: React.ReactNode }) {
  const can = await requireSmartDataPage('lookup')
  return <SmartDataShell lead={can.lead}>{children}</SmartDataShell>
}
