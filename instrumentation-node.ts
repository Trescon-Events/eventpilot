import { hydrateManagedKeys } from '@/app/lib/integrations/managed-keys'

/* Node-only part of instrumentation.ts (kept in its own file so the Edge bundle never sees crypto). Loads the API keys stored in EventPilot
   (Keys & Credentials) into process.env at start and re-syncs every minute. */
export async function startManagedKeys() {
  await hydrateManagedKeys().catch(() => {})
  const t = setInterval(() => { hydrateManagedKeys().catch(() => {}) }, 60_000)
  t.unref?.()
}
