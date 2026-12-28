/* What is left with Apollo and Lusha, from their own accounts, and when to warn (PRD section 8). Both checks are free. */
export interface Balance { used: number; total: number; left: number }
export interface Balances { apollo: Balance | null; lusha: Balance | null }
export interface AlertLimits { apolloAlertFirst: number; apolloAlertSecond: number; lushaAlertLeft: number }
export interface AlertState { apollo: number; lusha: number }

const make = (left: unknown, total: unknown): Balance | null =>
  typeof left === 'number' && typeof total === 'number' && total > 0 ? { left, total, used: total - left } : null

/** null = the key is missing or the provider did not answer. Never throws. */
export async function readBalances(env: Record<string, string | undefined> = process.env, http: typeof fetch = fetch): Promise<Balances> {
  const get = async (url: string, headers: Record<string, string>) => {
    try { const r = await http(url, { headers, signal: AbortSignal.timeout(10_000) }); return r.ok ? await r.json() : null } catch { return null }
  }
  const [a, l] = await Promise.all([
    env.APOLLO_API_KEY ? get('https://api.apollo.io/api/v1/users/api_profile?include_credit_usage=true', { 'x-api-key': env.APOLLO_API_KEY }) : null,
    env.LUSHA_API_KEY ? get('https://api.lusha.com/account/usage', { api_key: env.LUSHA_API_KEY }) : null,
  ])
  return { apollo: make(a?.num_credits_remaining, a?.effective_num_lead_credits), lusha: make(l?.usage?.credits?.remaining, l?.usage?.credits?.total) }
}

/** Each level warns once. A new billing cycle or a top-up lowers the level again, which re-arms it. */
export function dueAlerts(b: Balances, limits: AlertLimits, sent: AlertState): { alerts: { title: string; body: string }[]; state: AlertState } {
  const alerts: { title: string; body: string }[] = [], state = { ...sent }
  const n = (x: number) => x.toLocaleString('en-GB')
  if (b.apollo) {
    const percent = (b.apollo.used / b.apollo.total) * 100
    state.apollo = percent >= limits.apolloAlertSecond ? 2 : percent >= limits.apolloAlertFirst ? 1 : 0
    if (state.apollo > sent.apollo) alerts.push({ title: `Apollo credits are ${Math.floor(percent)}% used`, body: `${n(b.apollo.left)} of ${n(b.apollo.total)} credits are left in this billing cycle.` })
  }
  if (b.lusha) {
    state.lusha = b.lusha.left <= limits.lushaAlertLeft ? 1 : 0
    if (state.lusha > sent.lusha) alerts.push({ title: `Lusha has ${n(b.lusha.left)} credits left`, body: 'Buy more if phone numbers are still needed. If Lusha runs out, phones come from Apollo.' })
  }
  return { alerts, state }
}
