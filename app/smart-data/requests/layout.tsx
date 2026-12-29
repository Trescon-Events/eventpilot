import { requireSmartDataPage } from '@/app/lib/smart-data/access'

export default async function Layout({ children }: { children: React.ReactNode }) {
  await requireSmartDataPage('request')
  return children
}
