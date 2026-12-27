/* Cloudflare client for Signals. Uses a token limited to Zone: Read + Single Redirects: Edit (no DNS, no other settings), one per Cloudflare account.
   Only the redirect ruleset of a zone is ever read or written. Pure helpers are exported for tests. */

const API = 'https://api.cloudflare.com/client/v4'
const PHASE = 'http_request_dynamic_redirect'
export const RULE_TAG = 'EventPilot Signals: www to main address'

export type CfRule = { id?: string; action: string; expression: string; description?: string; enabled?: boolean; action_parameters?: unknown; last_updated?: string; version?: string; ref?: string }

/** The one rule this module creates: www.<domain> -> https://<domain><same path>, 301, query string kept. */
export function wwwRedirectRule(domain: string): CfRule {
  return {
    action: 'redirect', enabled: true, description: RULE_TAG,
    expression: `(http.host eq "www.${domain}")`,
    action_parameters: { from_value: { status_code: 301, preserve_query_string: true, target_url: { expression: `concat("https://${domain}", http.request.uri.path)` } } },
  }
}
/** Adds our rule unless an equivalent one already exists (by expression). Never touches the rules already there. */
export function mergeRules(existing: CfRule[], domain: string): { rules: CfRule[]; added: boolean } {
  const want = wwwRedirectRule(domain)
  if (existing.some(r => r.expression.replace(/\s+/g, '') === want.expression.replace(/\s+/g, '') && r.enabled !== false)) return { rules: existing, added: false }
  return { rules: [...existing, want], added: true }
}
export const withoutRule = (existing: CfRule[], ruleId: string): CfRule[] => existing.filter(r => r.id !== ruleId)
const validDomain = (d: string) => /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/.test(d)

type CfRes<T> = { success: boolean; result: T; errors?: { message: string }[] }
async function cf<T>(token: string, method: string, path: string, body?: unknown): Promise<{ status: number; res: CfRes<T> | null }> {
  const r = await fetch(API + path, { method, headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}), signal: AbortSignal.timeout(15_000) })
  return { status: r.status, res: (await r.json().catch(() => null)) as CfRes<T> | null }
}
const errText = (r: { status: number; res: CfRes<unknown> | null }) => `Cloudflare answered ${r.status}${r.res?.errors?.[0]?.message ? `: ${r.res.errors[0].message}` : ''}`

export async function verifyToken(token: string): Promise<{ ok: boolean; detail: string; zones: string[] }> {
  const v = await cf<{ status: string }>(token, 'GET', '/user/tokens/verify')
  if (v.status !== 200 || v.res?.result?.status !== 'active') return { ok: false, detail: errText(v), zones: [] }
  const z = await cf<{ name: string }[]>(token, 'GET', '/zones?per_page=50')
  return z.status === 200 ? { ok: true, detail: `Token is active and can see ${z.res?.result.length ?? 0} domain(s).`, zones: (z.res?.result ?? []).map(x => x.name) } : { ok: false, detail: `Token is active but cannot list domains. ${errText(z)}`, zones: [] }
}
export async function findZone(token: string, domain: string): Promise<string | null> {
  if (!validDomain(domain)) return null
  const z = await cf<{ id: string; name: string }[]>(token, 'GET', `/zones?name=${encodeURIComponent(domain)}`)
  return z.status === 200 ? z.res?.result.find(x => x.name === domain)?.id ?? null : null
}
async function getRules(token: string, zoneId: string): Promise<CfRule[]> {
  const r = await cf<{ rules?: CfRule[] }>(token, 'GET', `/zones/${zoneId}/rulesets/phases/${PHASE}/entrypoint`)
  if (r.status === 404) return []
  if (r.status !== 200) throw new Error(errText(r))
  return r.res?.result.rules ?? []
}
async function putRules(token: string, zoneId: string, rules: CfRule[]): Promise<CfRule[]> {
  const clean = rules.map(({ id, expression, action, action_parameters, description, enabled }) => ({ ...(id ? { id } : {}), expression, action, action_parameters, description, enabled }))
  const r = await cf<{ rules?: CfRule[] }>(token, 'PUT', `/zones/${zoneId}/rulesets/phases/${PHASE}/entrypoint`, { rules: clean })
  if (r.status !== 200) throw new Error(errText(r))
  return r.res?.result.rules ?? []
}
export async function addWwwRedirect(token: string, zoneId: string, domain: string): Promise<{ added: boolean; ruleId: string | null }> {
  const existing = await getRules(token, zoneId)
  const { rules, added } = mergeRules(existing, domain)
  if (!added) return { added: false, ruleId: null }
  const saved = await putRules(token, zoneId, rules)
  const ours = saved.find(r => r.description === RULE_TAG && r.expression.includes(`www.${domain}`))
  return { added: true, ruleId: ours?.id ?? null }
}
export async function removeRule(token: string, zoneId: string, ruleId: string): Promise<boolean> {
  const existing = await getRules(token, zoneId)
  if (!existing.some(r => r.id === ruleId)) return false
  await putRules(token, zoneId, withoutRule(existing, ruleId)); return true
}
