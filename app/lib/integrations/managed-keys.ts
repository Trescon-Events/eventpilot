import { getGlobalSecret, setGlobalSecret } from './global-secrets'
import { codeLink } from '@/app/lib/website-admin/website-code-link'
import { supabaseAdmin } from '@/app/lib/supabase'

/* Pasteable API keys (2026-12-27). For these 10 keys a value saved in EventPilot (encrypted, table global_integration_secrets) overrides the Railway
   variable of the same name at runtime, so rotating one is: paste in Keys & Credentials, Save and check. No Railway access, no redeploy.
   The ~130 places that read process.env.X are unchanged: hydrateManagedKeys() writes the stored value into process.env at server start and again
   every minute (see instrumentation.ts), so every instance converges. The Railway variable stays as the fallback when nothing is stored.
   LIMITS: clients a module builds once and caches (most Gemini helpers) pick the new key at the next restart; the video worker and GitHub Actions
   read their own environment and are not affected. */
export interface ManagedKey { id: string; env: string; label: string; test: (v: string) => Promise<'ok' | 'bad' | 'unknown'> }

async function probe(url: string, init: RequestInit, bad: number[] = [401, 403]): Promise<'ok' | 'bad' | 'unknown'> {
  try {
    const r = await fetch(url, { ...init, signal: AbortSignal.timeout(12_000) })
    if (r.ok) return 'ok'
    return bad.includes(r.status) ? 'bad' : 'unknown'
  } catch { return 'unknown' }
}

export const MANAGED_KEYS: ManagedKey[] = [
  { id: 'gemini', env: 'GEMINI_API_KEY', label: 'Gemini', test: v => probe('https://generativelanguage.googleapis.com/v1beta/models', { headers: { 'x-goog-api-key': v } }, [400, 401, 403]) },
  { id: 'openai', env: 'OPENAI_API_KEY', label: 'OpenAI', test: v => probe('https://api.openai.com/v1/models', { headers: { Authorization: `Bearer ${v}` } }) },
  { id: 'resend', env: 'RESEND_API_KEY', label: 'Resend', test: async v => {
    // a send-only restricted key is valid but may not list domains: Resend answers 401 with name "restricted_api_key" for that
    try {
      const r = await fetch('https://api.resend.com/domains', { headers: { Authorization: `Bearer ${v}` }, signal: AbortSignal.timeout(12_000) })
      if (r.ok) return 'ok'
      const j = await r.json().catch(() => ({})) as { name?: string }
      if (j.name === 'restricted_api_key') return 'ok'
      return r.status === 401 || r.status === 403 ? 'bad' : 'unknown'
    } catch { return 'unknown' }
  } },
  { id: 'firecrawl', env: 'FIRECRAWL_API_KEY', label: 'Firecrawl', test: v => probe('https://api.firecrawl.dev/v1/team/credit-usage', { headers: { Authorization: `Bearer ${v}` } }) },
  { id: 'serper', env: 'SERPER_API_KEY', label: 'Serper', test: v => probe('https://google.serper.dev/account', { headers: { 'X-API-KEY': v } }) },
  { id: 'photoroom', env: 'PHOTOROOM_API_KEY', label: 'PhotoRoom', test: v => probe('https://image-api.photoroom.com/v1/account', { headers: { 'x-api-key': v } }) },
  { id: 'cloudconvert', env: 'CLOUDCONVERT_API_KEY', label: 'CloudConvert', test: v => probe('https://api.cloudconvert.com/v2/users/me', { headers: { Authorization: `Bearer ${v}` } }) },
  { id: 'fal', env: 'FAL_API_KEY', label: 'fal.ai', test: async () => 'unknown' },     // no free, side-effect-free check exists
  // Opens the small Worker that shows and gives access to the code of a website. The Worker has no test call of its own; it answers 401 to a wrong key.
  { id: 'website-code', env: 'WEBSITE_CODE_KEY', label: 'Website code access', test: v => (codeLink().url ? probe(codeLink().url, { method: 'POST', headers: { Authorization: `Bearer ${v}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ op: 'show', repo: 'worldaishow-philippines' }) }, [401]) : Promise.resolve('unknown')) },
  { id: 'audo', env: 'AUDO_API_KEY', label: 'Audo AI', test: async () => 'unknown' },
]
export const managedKey = (id: string) => MANAGED_KEYS.find(k => k.id === id)
export const secretIdOf = (k: ManagedKey) => `key_${k.env.toLowerCase()}`
export const prevSecretIdOf = (k: ManagedKey) => `${secretIdOf(k)}__previous`

/** Pure: a pasted value must look like one key, not a sentence, a header or a note. */
export function cleanKey(raw: string): string | null {
  const v = (raw ?? '').trim().replace(/^Bearer\s+/i, '')
  return /^[\x21-\x7e]{12,512}$/.test(v) ? v : null
}

/** Copies every stored key into process.env (stored value wins over Railway's). One query, safe to call often. */
export async function hydrateManagedKeys(): Promise<number> {
  let n = 0
  for (const k of MANAGED_KEYS) {
    try {
      const v = await getGlobalSecret(secretIdOf(k))
      if (v && process.env[k.env] !== v) { process.env[k.env] = v; n++ }
    } catch { /* leave the Railway value in place */ }
  }
  return n
}

export async function saveManagedKey(k: ManagedKey, value: string, by: string | null): Promise<void> {
  const prev = (await getGlobalSecret(secretIdOf(k))) ?? process.env[k.env] ?? null
  if (prev && prev !== value) await setGlobalSecret(prevSecretIdOf(k), `${k.label} (previous)`, prev, by)
  await setGlobalSecret(secretIdOf(k), k.label, value, by)
  process.env[k.env] = value
}

export async function restorePrevious(k: ManagedKey, by: string | null): Promise<boolean> {
  const prev = await getGlobalSecret(prevSecretIdOf(k)); if (!prev) return false
  await saveManagedKey(k, prev, by); return true
}

export async function managedStatus(): Promise<Record<string, { stored: boolean; updatedAt: string | null; hasPrevious: boolean; railwaySet: boolean }>> {
  const out: Record<string, { stored: boolean; updatedAt: string | null; hasPrevious: boolean; railwaySet: boolean }> = {}
  const { data } = await supabaseAdmin.from('global_integration_secrets').select('id, updated_at').in('id', MANAGED_KEYS.flatMap(k => [secretIdOf(k), prevSecretIdOf(k)]))
  const m = new Map((data ?? []).map(r => [r.id as string, r.updated_at as string]))
  for (const k of MANAGED_KEYS) out[k.id] = { stored: m.has(secretIdOf(k)), updatedAt: m.get(secretIdOf(k)) ?? null, hasPrevious: m.has(prevSecretIdOf(k)), railwaySet: !!process.env[k.env] }
  return out
}
