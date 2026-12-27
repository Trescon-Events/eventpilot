/* Runs once when a server instance starts. Loads the API keys stored in EventPilot (Keys & Credentials) into process.env and re-syncs every minute,
   so a key pasted there takes effect without touching Railway or redeploying. See app/lib/integrations/managed-keys.ts. */
export async function register() {
  if (process.env.NEXT_RUNTIME !== 'nodejs') return
  const { hydrateManagedKeys } = await import('@/app/lib/integrations/managed-keys')
  await hydrateManagedKeys().catch(() => {})
  const t = setInterval(() => { hydrateManagedKeys().catch(() => {}) }, 60_000)
  t.unref?.()
}
