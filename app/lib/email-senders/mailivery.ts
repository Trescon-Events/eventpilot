import { getGlobalSecret, getGlobalSecretStatus, setGlobalSecret } from '@/app/lib/integrations/global-secrets'

/* Mailivery connection. The API key is stored encrypted in the database (global_integration_secrets), typed in by an admin on the Email Senders overview; it is never put in an env var or shown again.
   Mailivery calls a mailbox a "campaign". The base address is https://app.mailivery.io/api/v1 with a bearer key; 240 calls a minute. */
export const MAILIVERY_SECRET_ID = 'mailivery_api_key'
const BASE = 'https://app.mailivery.io/api/v1'

export const mailiveryStatus = () => getGlobalSecretStatus(MAILIVERY_SECRET_ID)
export const saveMailiveryKey = (key: string, staffId: string) => setGlobalSecret(MAILIVERY_SECRET_ID, 'Mailivery API key (Email Senders)', key.trim(), staffId)

/** Read-only call used to prove the key works and to learn the response shape. Returns the HTTP status and the names of the fields, never the key. */
export async function testMailivery(): Promise<{ ok: boolean; status: number; message: string; fields?: string[]; count?: number }> {
  const key = await getGlobalSecret(MAILIVERY_SECRET_ID)
  if (!key) return { ok: false, status: 0, message: 'No Mailivery key is saved yet.' }
  const res = await fetch(`${BASE}/campaigns`, { headers: { Authorization: `Bearer ${key}`, Accept: 'application/json' }, cache: 'no-store' }).catch(() => null)
  if (!res) return { ok: false, status: 0, message: 'Could not reach Mailivery.' }
  const body = await res.json().catch(() => null) as unknown
  if (!res.ok) return { ok: false, status: res.status, message: res.status === 401 ? 'Mailivery rejected the key.' : `Mailivery answered ${res.status}.` }
  const list = Array.isArray(body) ? body : Array.isArray((body as { data?: unknown })?.data) ? (body as { data: unknown[] }).data : null
  const first = (list?.[0] ?? body) as Record<string, unknown> | null
  return { ok: true, status: res.status, message: list ? `Connected. Mailivery returned ${list.length} mailbox${list.length === 1 ? '' : 'es'}.` : 'Connected, but the response was not a list.', fields: first && typeof first === 'object' ? Object.keys(first).slice(0, 40) : [], count: list?.length }
}
