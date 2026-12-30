import { supabaseAdmin } from '@/app/lib/supabase'
import { hubspotCall } from '@/app/lib/hubspot/crm-client'
import { ok } from './db'
import { TARGETS } from './target-rules'
import { COMPANY_FIELDS, CONTACT_FIELDS, NEVER, propertyFor, type Mapping } from './hubspot-fields'

/* The HubSpot field list, and a module admin's approval of exactly that list. Any change takes the approval away. */
export const effective = (m: Mapping): Mapping => Object.fromEntries([...CONTACT_FIELDS.map(f => [`contact.${f.key}`, propertyFor('contact', f, m)]), ...COMPANY_FIELDS.map(f => [`company.${f.key}`, propertyFor('company', f, m)])])

export async function getMapping(): Promise<{ mapping: Mapping; approved: { by: string; at: string } | null }> {
  const rows = ok(await supabaseAdmin.from('ld_settings').select('key, value').in('key', ['hubspotMapping', 'hubspotMappingApproved'])) ?? []
  const mapping = (rows.find(r => r.key === 'hubspotMapping')?.value ?? {}) as Mapping
  const a = rows.find(r => r.key === 'hubspotMappingApproved')?.value as { by: string; at: string; list: Mapping } | undefined
  const now = effective(mapping), same = !!a && Object.keys(now).every(k => (a.list[k] ?? null) === now[k])
  return { mapping, approved: same ? { by: a!.by, at: a!.at } : null }
}

/** Changes one field after checking that HubSpot has it and that it is allowed. */
export async function setMapping(key: string, property: string | null, staffId: string): Promise<string | null> {
  const [object, name] = key.split('.'), field = (object === 'contact' ? CONTACT_FIELDS : object === 'company' ? COMPANY_FIELDS : []).find(f => f.key === name)
  if (!field) return 'Unknown field.'
  if (field.native) return 'This is a HubSpot default field. It cannot be changed here.'
  if (property) {
    if (NEVER.test(property)) return 'Smart Data never writes to that HubSpot field.'
    if (!/^[a-z0-9_]+$/.test(property)) return 'Use HubSpot\'s internal name, such as "jobtitle".'
    const r = await hubspotCall('GET', `/crm/v3/properties/${object === 'contact' ? 'contacts' : 'companies'}/${property}`)
    if (r.status === 404) return `HubSpot has no field called "${property}".`
    if (r.status >= 300) return `HubSpot could not be asked (${r.status}).`
    if (r.body.modificationMetadata?.readOnlyValue || r.body.calculated) return 'HubSpot does not allow that field to be changed.'
  }
  const { mapping } = await getMapping()
  ok(await supabaseAdmin.from('ld_settings').upsert({ key: 'hubspotMapping', value: { ...mapping, [key]: property }, updated_by: staffId, updated_at: new Date().toISOString() }))
  return null
}
/* Without these, contacts would arrive unlabelled or in no marketing list, or a do-not-call number would arrive looking like any other. */
const REQUIRED = ['tags', 'emailCheckedOn', 'enrichedOn', 'doNotCall', ...TARGETS.map(f => `target_${f}`)]
export async function approveMapping(staffId: string): Promise<string | null> {
  const { mapping } = await getMapping(), now = effective(mapping), none = CONTACT_FIELDS.filter(f => REQUIRED.includes(f.key) && !now[`contact.${f.key}`]).map(f => f.label)
  if (none.length) return `Choose a HubSpot field first for: ${none.join(', ')}.`
  ok(await supabaseAdmin.from('ld_settings').upsert({ key: 'hubspotMappingApproved', value: { by: staffId, at: new Date().toISOString(), list: now }, updated_by: staffId, updated_at: new Date().toISOString() }))
  return null
}
