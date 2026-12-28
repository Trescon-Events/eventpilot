import { requireSmartDataPage } from '@/app/lib/smart-data/access'

/* DRT lead, backup manager and admins only. */
export default async function Layout({ children }: { children: React.ReactNode }) {
  await requireSmartDataPage('lead')
  return children
}
