import { requireSmartDataPage } from '@/app/lib/smart-data/access'

/* Super admin, module admins, DRT lead and backup manager. The middleware only checks that someone is signed in. */
export default async function Layout({ children }: { children: React.ReactNode }) {
  await requireSmartDataPage('lead')
  return children
}
