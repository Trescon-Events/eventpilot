import { hydrateManagedKeys } from '@/app/lib/integrations/managed-keys'
import { checkCredits } from '@/app/lib/credits/service'
import { runDueSummaries } from '@/app/lib/website-admin/daily-summary-run'

/* Node-only part of instrumentation.ts (kept in its own file so the Edge bundle never sees crypto). Loads the API keys stored in EventPilot
   (Keys & Credentials) into process.env at start and re-syncs every minute. */
export async function startManagedKeys() {
  await hydrateManagedKeys().catch(() => {})
  const t = setInterval(() => { hydrateManagedKeys().catch(() => {}) }, 60_000)
  t.unref?.()
}

/* The website daily summary, checked every 5 minutes (GitHub's schedule runs hours late). Live service only: a laptop uses the same database and must never send the real email. */
export function startDailySummaries() {
  if (process.env.RAILWAY_ENVIRONMENT_NAME !== 'production') return
  let running = false
  const t = setInterval(() => {
    if (running) return
    running = true
    runDueSummaries()
      .then(r => { for (const [id, v] of Object.entries(r)) if (/^(sent|failed)/.test(v)) console.log(`[daily-summary] ${id}: ${v}`) })
      .catch(e => console.error('[daily-summary]', e instanceof Error ? e.message : e))
      .finally(() => { running = false })
  }, 5 * 60_000)
  t.unref?.()
}

/* Balances of every paid tool, read each hour, with a warning when one runs low (app/lib/credits). It runs here and not in the data worker because only this service
   holds every tool's key. Live service only, for the same reason as above. */
export function startCreditChecks() {
  if (process.env.RAILWAY_ENVIRONMENT_NAME !== 'production') return
  let running = false
  const go = () => {
    if (running) return
    running = true
    checkCredits().catch(e => console.error('[credits]', e instanceof Error ? e.message : e)).finally(() => { running = false })
  }
  setTimeout(go, 60_000).unref?.()
  setInterval(go, 3600_000).unref?.()
}
