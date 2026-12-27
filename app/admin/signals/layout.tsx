import { requireSignals } from '@/app/lib/signals/access'
import SignalsNav from './SignalsNav'

/* Real gate for Signals: platform admins, module_access 'signals', or a named section owner/backup. */
export default async function SignalsLayout({ children }: { children: React.ReactNode }) {
  const { level } = await requireSignals()
  return <><SignalsNav isAdmin={level === 'admin'} />{children}</>
}
