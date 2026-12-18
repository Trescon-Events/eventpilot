import { supabaseAdmin } from '@/app/lib/supabase'
import { getGlobalSecret, getGlobalSecretStatus, setGlobalSecret } from '@/app/lib/integrations/global-secrets'

/* Mailivery connection. The API key is stored encrypted in the database (global_integration_secrets), typed in by an admin on the Email Senders overview; it is never put in an env var or shown again.
   Mailivery calls a mailbox a "campaign". The base address is https://app.mailivery.io/api/v1 with a bearer key; 240 calls a minute. */
export const MAILIVERY_SECRET_ID = 'mailivery_api_key'
const BASE = 'https://app.mailivery.io/api/v1'

export const mailiveryStatus = () => getGlobalSecretStatus(MAILIVERY_SECRET_ID)
export const saveMailiveryKey = (key: string, staffId: string) => setGlobalSecret(MAILIVERY_SECRET_ID, 'Mailivery API key (Email Senders)', key.trim(), staffId)

/** Read-only call used to prove the key works and to learn the response shape. Returns the HTTP status and the names of the fields, never the key. */
/** One page of mailboxes. The docs say page/per_page (max 100) and a Content-Type header; the first shape that Mailivery accepts wins, and the shape used is reported. */
async function listPage(h: Record<string, string>, page: number): Promise<{ res: Response | null; body: unknown; shape: string }> {
  const shapes: { name: string; qs: string; headers: Record<string, string> }[] = [
    { name: 'page+per_page+content-type', qs: `?page=${page}&per_page=100`, headers: { ...h, 'Content-Type': 'application/json' } },
    { name: 'page+per_page', qs: `?page=${page}&per_page=100`, headers: h },
    { name: 'all-params', qs: `?page=${page}&per_page=100&sort_column=created_at&sort_direction=asc&include_connection_details=false&owner_details=false`, headers: { ...h, 'X-Request-ID': `ep-${Date.now()}` } },
    { name: 'plain', qs: page === 1 ? '' : `?page=${page}`, headers: { ...h, 'Content-Type': 'application/json' } },
  ]
  let last: { res: Response | null; body: unknown; shape: string } = { res: null, body: null, shape: '' }
  for (const sh of shapes) {
    const res = await fetch(`${BASE}/campaigns${sh.qs}`, { headers: sh.headers, cache: 'no-store' }).catch(() => null)
    const body = res ? await res.json().catch(() => null) as unknown : null
    last = { res, body, shape: sh.name }
    if (!res || res.ok || res.status === 401) break   // only a 400 is worth retrying with a different shape
  }
  return last
}

/** Mailivery's own error text (short, never contains our key) so a 400 says what it wants. */
function errText(body: unknown): string {
  const b = body as { message?: unknown; error?: unknown; errors?: unknown } | null
  const t = typeof b?.message === 'string' ? b.message : typeof b?.error === 'string' ? b.error : b?.errors ? JSON.stringify(b.errors) : ''
  return t.slice(0, 240)
}

export async function testMailivery(): Promise<{ ok: boolean; status: number; message: string; fields?: string[]; count?: number }> {
  const key = await getGlobalSecret(MAILIVERY_SECRET_ID)
  if (!key) return { ok: false, status: 0, message: 'No Mailivery key is saved yet.' }
  const probe = await fetch(`${BASE}/account/limits`, { headers: { Authorization: `Bearer ${key}`, Accept: 'application/json' }, cache: 'no-store' }).then(async r => { const j = await r.json().catch(() => null) as { message?: unknown; data?: { email_per_day?: { total?: unknown; used?: unknown } } } | null; return r.ok ? `account limits OK (${j?.data?.email_per_day?.used ?? '?'} of ${j?.data?.email_per_day?.total ?? '?'} emails a day allocated)` : `account limits ${r.status}${typeof j?.message === 'string' ? `: ${j.message.slice(0, 120)}` : ''}` }).catch(() => 'account limits unreachable')
  const { res, body, shape } = await listPage({ Authorization: `Bearer ${key}`, Accept: 'application/json' }, 1)
  if (!res) return { ok: false, status: 0, message: 'Could not reach Mailivery.' }
  if (!res.ok) return { ok: false, status: res.status, message: res.status === 401 ? 'Mailivery rejected the key.' : `Mailivery answered ${res.status}${errText(body) ? `: ${errText(body)}` : '.'} (tried every request shape; last: ${shape}). Other check: ${probe}.` }
  const list = Array.isArray(body) ? body : Array.isArray((body as { data?: unknown })?.data) ? (body as { data: unknown[] }).data : null
  const first = (list?.[0] ?? body) as Record<string, unknown> | null
  return { ok: true, status: res.status, message: list ? `Connected. Mailivery returned ${list.length} mailbox${list.length === 1 ? '' : 'es'} (request shape: ${shape}). Other check: ${probe}.` : 'Connected, but the response was not a list.', fields: first && typeof first === 'object' ? Object.keys(first).slice(0, 40) : [], count: list?.length }
}

/* Daily pull: each mailbox's Mailivery health score, averaged per domain and stored as a reading (source 'mailivery', metric 'health_score').
   The response field names are matched loosely because the exact shape was only confirmed from the docs index; anything that does not match is skipped and reported, never thrown, so a change on Mailivery's side cannot break the daily job. */
type Obj = Record<string, unknown>
const pick = (o: Obj, keys: string[]) => { for (const k of keys) if (o[k] !== undefined && o[k] !== null) return o[k]; return undefined }
export async function syncMailivery(): Promise<{ skipped?: string; domains: number; mailboxes: number; unmatched: number }> {
  const key = await getGlobalSecret(MAILIVERY_SECRET_ID)
  if (!key) return { skipped: 'No Mailivery key saved.', domains: 0, mailboxes: 0, unmatched: 0 }
  const h = { Authorization: `Bearer ${key}`, Accept: 'application/json' }
  const list: Obj[] = []
  for (let page = 1; page <= 20; page++) {
    const { res, body } = await listPage(h, page)
    if (!res?.ok) return { skipped: `Mailivery list call failed (${res?.status ?? 'no answer'}).`, domains: 0, mailboxes: 0, unmatched: 0 }
    const b = body as Obj | null
    list.push(...((Array.isArray(b?.data) ? b.data : []) as Obj[]))
    const last = Number((b?.meta as Obj | undefined)?.last_page ?? 1)
    if (page >= last) break
  }
  const byDomain = new Map<string, number[]>(); let unmatched = 0; let mailboxes = 0
  for (const c of list) {
    const email = String(pick(c, ['email', 'email_address', 'address', 'name']) ?? '').toLowerCase(); const id = pick(c, ['id', 'campaign_id', 'campaignId'])
    if (!email.includes('@') || id === undefined) { unmatched++; continue }
    const r = await fetch(`${BASE}/campaigns/${encodeURIComponent(String(id))}/get-health-score-points`, { method: 'PATCH', headers: h, cache: 'no-store' }).catch(() => null)
    const j = r?.ok ? await r.json().catch(() => null) as Obj | null : null
    const score = Number(pick(j ?? {}, ['health_score', 'score', 'healthScore', 'points']) ?? pick((j?.data ?? {}) as Obj, ['health_score', 'score', 'healthScore', 'points']))
    if (!Number.isFinite(score)) { unmatched++; continue }
    const dom = email.split('@')[1]; byDomain.set(dom, [...(byDomain.get(dom) ?? []), score]); mailboxes++
  }
  const { data: doms } = await supabaseAdmin.from('email_domains').select('id, domain').in('domain', [...byDomain.keys()])
  const rows = (doms ?? []).map(d => { const v = byDomain.get(d.domain)!; return { domain_id: d.id, source: 'mailivery', metric: 'health_score', value: String(Math.round(v.reduce((a, b) => a + b, 0) / v.length)) } })
  if (rows.length) await supabaseAdmin.from('email_reputation_readings').insert(rows)
  return { domains: rows.length, mailboxes, unmatched }
}
