import type { TcsSession } from '@/app/lib/access/session'
import { hasModuleAccess } from '@/app/lib/access/module-access'
import { websiteRole, WEBSITE_MODULE_KEY, type WebsiteRole } from './access'
import { SERIES, type Series } from './profiles-list'
import { seriesHome } from './site-details-store'

/** A person's role for a whole series is their role on the page of the series: its approvers approve new editions, so no administrator is needed for them. */
export async function seriesRole(session: TcsSession | null, series: Series): Promise<{ role: WebsiteRole | null; homeId: string | null }> {
  if (!session || session.vt) return { role: null, homeId: null }
  const home = await seriesHome(series)
  if (home) return { role: await websiteRole(session, home.anchorId), homeId: home.anchorId }
  return { role: session.adm ? 'admin' : (await hasModuleAccess(session.sid, WEBSITE_MODULE_KEY, 'user')) ? 'editor' : null, homeId: null }
}
export async function canOpenSetup(session: TcsSession | null): Promise<boolean> {
  for (const s of SERIES) if ((await seriesRole(session, s)).role) return true
  return false
}
