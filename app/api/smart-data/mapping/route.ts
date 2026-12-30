import { NextRequest, NextResponse } from 'next/server'
import { bad, guarded } from '@/app/lib/smart-data/guarded'
import { audit } from '@/app/lib/smart-data/requests'
import { approveMapping, effective, getMapping, setMapping } from '@/app/lib/smart-data/mapping'
import { COMPANY_FIELDS, CONTACT_FIELDS, RULE_LABEL } from '@/app/lib/smart-data/hubspot-fields'

/* Which HubSpot fields are written. Nothing is sent until a module admin approves the list, and any change needs a new approval. */
export const GET = (req: NextRequest) => guarded(req, 'lead', async who => {
  const { mapping, approved } = await getMapping(), now = effective(mapping)
  // The email is not one of the fields that can be chosen: it is how a contact is found.
  const email = { key: 'contact.email', object: 'contact', label: 'Email', property: 'email', native: true, rule: 'For a new contact, or when HubSpot has none', note: 'Contacts are found by it. An address already in HubSpot is never changed.' }
  const rows = [email, ...[...CONTACT_FIELDS.map(f => ({ ...f, object: 'contact' })), ...COMPANY_FIELDS.map(f => ({ ...f, object: 'company' }))].map(f => ({ key: `${f.object}.${f.key}`, object: f.object, label: f.label, property: now[`${f.object}.${f.key}`], native: !!f.native, rule: RULE_LABEL[f.rule], note: f.note }))]
  return NextResponse.json({ rows, approved, admin: who.can.admin })
})
export const POST = (req: NextRequest) => guarded(req, 'admin', async who => {
  const b = await req.json().catch(() => ({})) as { action?: string; key?: string; property?: string | null }
  if (b.action === 'approve') { const e = await approveMapping(who.staffId); if (e) return bad(e) }
  else if (b.action === 'set') { const e = await setMapping(String(b.key), String(b.property ?? '').trim() || null, who.staffId); if (e) return bad(e) }
  else return bad('Unknown action.')
  await audit(null, who.staffId, `mapping_${b.action}`, b)
  return NextResponse.json({ ok: true })
})
