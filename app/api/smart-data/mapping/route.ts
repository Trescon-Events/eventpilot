import { NextRequest, NextResponse } from 'next/server'
import { bad, guarded } from '@/app/lib/smart-data/guarded'
import { audit } from '@/app/lib/smart-data/requests'
import { approveMapping, getMapping, mapPage, markOf, matches, newHubField, newProviderField, newSmartField, properties, readFrom, removeSmartField, renameHubField, renameSmartField, setMapping, setMatches, setSending, setSource } from '@/app/lib/smart-data/mapping'
import { RULE_LABEL } from '@/app/lib/smart-data/hubspot-fields'

/* Field mapping: Apollo and Lusha → Smart Data → HubSpot. Nothing is sent until a module admin approves it, and any change needs a new approval.
   Matching a word to one of HubSpot's own dropdown values is daily work, so the DRT lead can do it and it needs no approval, as with country names.
   Two actions write to HubSpot itself (hub_new, hub_rename): the person has to type the name, and it is checked again here. */
const failed = (e: unknown) => { console.error('[field mapping]', e instanceof Error ? e.message : e); return bad(e instanceof Error && /^HubSpot/.test(e.message) ? e.message : 'That did not work. Reload the page and look before trying again.', 502) }
export const GET = (req: NextRequest) => guarded(req, 'lead', async who => {
  const q = req.nextUrl.searchParams, match = q.get('match')
  try {
    if (match) { const m = await matches(match); return m ? NextResponse.json(m) : bad('Unknown field.', 404) }
    if (q.get('choices')) {
      const pick = async (o: 'contact' | 'company') => (await properties(o)).filter(p => p.writable).map(p => ({ name: p.name, label: p.label, type: p.type, native: p.native }))
      const [contact, company] = await Promise.all([pick('contact'), pick('company')])
      return NextResponse.json({ contact, company })
    }
    return NextResponse.json({ ...(await mapPage()), rules: RULE_LABEL, admin: who.can.admin })
  } catch (e) { return failed(e) }
})
export const POST = (req: NextRequest) => guarded(req, 'lead', async who => {
  const b = await req.json().catch(() => ({})) as Record<string, unknown>, key = String(b.key ?? ''), me = who.staffId, of = b.of === 'company' ? 'company' : 'person', object = b.object === 'company' ? 'company' : 'contact', provider = b.provider === 'lusha' ? 'lusha' : 'apollo'
  if (b.action !== 'match' && !who.can.admin) return bad('Only a module admin can change the mapping.', 403)
  try {
    // The page showed what it was before. If someone else changed the mapping since, the person must look again.
    if (b.action !== 'match' && b.mark !== markOf(await getMapping())) return bad('Someone changed this mapping a moment ago. Look at it again, then make your change.', 409)
    let e: string | null
    if (b.action === 'approve') e = await approveMapping(me)
    else if (b.action === 'set') e = await setMapping(key, String(b.property ?? '').trim() || null, me)
    else if (b.action === 'send') e = await setSending(key, b.on === true, me)
    else if (b.action === 'source') e = await setSource(key, b.to ? String(b.to) : null, me)
    else if (b.action === 'match') e = await setMatches(key, (Array.isArray(b.pairs) ? b.pairs : []).map((p: { value?: unknown; option?: unknown }) => ({ value: String(p?.value ?? ''), option: p?.option == null ? null : String(p.option) })), me)
    else if (b.action === 'smart_new') e = await newSmartField(key, b.label, me)
    else if (b.action === 'smart_rename') e = await renameSmartField(of, key, b.label, me)
    else if (b.action === 'smart_remove') e = await removeSmartField(of, key, me)
    else if (b.action === 'read_from') e = await readFrom(provider, key, String(b.path ?? ''), me)
    else if (b.action === 'provider_field') e = await newProviderField(provider, String(b.path ?? ''), b.use === true, me)
    else if (b.action === 'hub_new') { const r = await newHubField(key, b, me); e = 'error' in r ? r.error : null; if (!('error' in r)) b.name = r.name }
    else if (b.action === 'hub_rename') e = await renameHubField(object, String(b.property ?? ''), b)
    else return bad('Unknown action.')
    if (e) return bad(e)
    await audit(null, me, `mapping_${b.action}`, { ...b, mark: undefined, typed: undefined })
    return NextResponse.json({ ok: true })
  } catch (e) { return failed(e) }
})
