import { supabaseAdmin } from '@/app/lib/supabase'
import { getGoogleServiceAccountToken } from '@/app/lib/security/google-service-account-auth'
import type { QueryRow } from './seo-audit-checks'

/* Search Console reads for a registered website, through the shared service account. Read-only. */
export const iso = (d: Date) => d.toISOString().slice(0, 10)
export const daysAgo = (n: number) => { const d = new Date(); d.setUTCDate(d.getUTCDate() - n); return d }

export async function gscQuery(token: string, property: string, body: object) {
  const res = await fetch(`https://www.googleapis.com/webmasters/v3/sites/${encodeURIComponent(property)}/searchAnalytics/query`, {
    method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(20_000),
  })
  const j = await res.json().catch(() => ({})) as { rows?: { keys?: string[]; clicks: number; impressions: number; ctr: number; position: number }[]; error?: { message?: string } }
  if (!res.ok) throw new Error(j.error?.message ?? `Search Console error (HTTP ${res.status})`)
  return j.rows ?? []
}
export const shapeRows = (r: Awaited<ReturnType<typeof gscQuery>>): QueryRow[] => r.map(x => ({ key: x.keys?.[0] ?? '', clicks: x.clicks, impressions: x.impressions, ctr: x.ctr, position: x.position }))

export async function gscConnection(siteId: string): Promise<{ token: string; property: string } | { error?: string }> {
  const { data: conn } = await supabaseAdmin.from('site_connections').select('property_ref').eq('site_id', siteId).eq('provider', 'search_console').maybeSingle()
  if (!conn?.property_ref) return {}
  const token = await getGoogleServiceAccountToken()
  return token ? { token, property: conn.property_ref as string } : { error: 'Google service account not configured.' }
}
