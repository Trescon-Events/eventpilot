import { supabaseAdmin } from '@/app/lib/supabase'

/* Finds which of OUR Microsoft 365 tenants a domain belongs to, with no credentials: Microsoft publishes a domain's tenant id in its public OpenID configuration.
   Our tenants' ids are learned the same way from their initial domains (<name>.onmicrosoft.com), so nothing is typed in by hand. A domain that is not in any
   Microsoft 365 tenant (or is in someone else's) is left alone. Runs daily; only fills the Microsoft tenant when it is empty, never overwrites one a person set. */
export const tenantGuidFrom = (issuer: unknown): string | null => (typeof issuer === 'string' ? issuer.match(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i)?.[0]?.toLowerCase() ?? null : null)
async function guid(domain: string): Promise<string | null> {
  const r = await fetch(`https://login.microsoftonline.com/${encodeURIComponent(domain)}/v2.0/.well-known/openid-configuration`, { signal: AbortSignal.timeout(10_000) }).catch(() => null)
  if (!r?.ok) return null
  return tenantGuidFrom(((await r.json().catch(() => ({}))) as { issuer?: string }).issuer)
}
export async function syncTenants(): Promise<{ checked: number; assigned: { domain: string; tenant: string }[] }> {
  const { data: tenants } = await supabaseAdmin.from('email_tenants').select('id, name')
  const known = new Map<string, { id: string; name: string }>()
  for (const t of tenants ?? []) { const g = await guid(`${t.name}.onmicrosoft.com`); if (g) known.set(g, t) }
  if (!known.size) return { checked: 0, assigned: [] }
  const { data: doms } = await supabaseAdmin.from('email_domains').select('id, domain').is('tenant_id', null).neq('lifecycle', 'retired')
  const assigned: { domain: string; tenant: string }[] = []
  const todo = [...(doms ?? [])]
  await Promise.all(Array.from({ length: 8 }, async () => {
    for (let d = todo.shift(); d; d = todo.shift()) {
      const t = known.get((await guid(d.domain)) ?? '')
      if (!t) continue
      await supabaseAdmin.from('email_domains').update({ tenant_id: t.id }).eq('id', d.id).is('tenant_id', null)
      await supabaseAdmin.from('email_audit').insert({ actor_id: null, actor_name: 'Daily check', action: 'updated', entity: 'email_domains', entity_id: d.id, before: { tenant_id: null }, after: { tenant_id: t.id }, reason: `Detected from Microsoft's public record: this domain belongs to the ${t.name} tenant.` })
      assigned.push({ domain: d.domain, tenant: t.name })
    }
  }))
  return { checked: doms?.length ?? 0, assigned }
}
