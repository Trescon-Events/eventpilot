// Which HubSpot company is ours, when the one at the same website has another name. DRT decides; this only finds the candidates. Reads only.
import type { HubSpotCall } from '@/app/lib/hubspot/crm-client'
import { RateLimited } from './ledger'
import { HUBSPOT_PORTAL } from './hubspot-fields'

export interface CompanyChoice { id: string; name: string; domain: string | null; country: string | null; contacts: number; /** found by the website we hold */ sameWebsite: boolean; url: string }
type Rec = { id: string; properties: Record<string, string | null> }
const PROPS = ['name', 'domain', 'country', 'num_associated_contacts']
const view = (r: Rec, website: string | null): CompanyChoice => ({ id: String(r.id), name: r.properties.name ?? 'No name', domain: r.properties.domain, country: r.properties.country, contacts: Number(r.properties.num_associated_contacts) || 0, sameWebsite: !!website && r.properties.domain?.toLowerCase() === website, url: `https://app.hubspot.com/contacts/${HUBSPOT_PORTAL}/record/0-2/${r.id}` })

export async function companyChoices(call: HubSpotCall, ours: { name: string; domain: string | null }, typed: string): Promise<CompanyChoice[]> {
  const search = async (body: object) => {
    const r = await call('POST', '/crm/v3/objects/companies/search', { limit: 10, properties: PROPS, ...body })
    if (r.status === 429) throw new RateLimited('HubSpot')
    if (r.status >= 300) throw new Error(`HubSpot search failed (${r.status})`)
    return (r.body.results ?? []) as Rec[]
  }
  const query = typed.trim().slice(0, 100) || ours.name, [byName, bySite] = await Promise.all([search({ query }), ours.domain ? search({ filterGroups: [{ filters: [{ propertyName: 'domain', operator: 'EQ', value: ours.domain }] }] }) : []])
  return [...new Map([...byName, ...bySite].map(r => [String(r.id), view(r, ours.domain)])).values()].sort((a, b) => Number(a.sameWebsite) - Number(b.sameWebsite) || b.contacts - a.contacts)
}
export async function hubspotCompany(call: HubSpotCall, id: string): Promise<{ id: string; name: string } | null> {
  if (!/^\d{1,20}$/.test(id)) return null
  const r = await call('GET', `/crm/v3/objects/companies/${id}?properties=name`)
  if (r.status === 429) throw new RateLimited('HubSpot')
  if (r.status === 404) return null
  if (r.status >= 300) throw new Error(`HubSpot failed (${r.status})`)
  return { id: String(r.body.id), name: r.body.properties?.name ?? 'No name' }
}
