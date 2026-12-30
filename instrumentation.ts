/* Runs once when a server instance starts. See instrumentation-node.ts and app/lib/integrations/managed-keys.ts. */
export async function register() {
  if (process.env.NEXT_RUNTIME === 'nodejs') {
    const { startManagedKeys, startDailySummaries, startCreditChecks } = await import('./instrumentation-node')
    await startManagedKeys()
    startDailySummaries()
    startCreditChecks()
  }
}
