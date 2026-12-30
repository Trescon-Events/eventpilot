import { NextRequest, NextResponse } from 'next/server'
import { bad, guarded } from '@/app/lib/smart-data/guarded'
import { supabaseAdmin } from '@/app/lib/supabase'
import { isSuperAdminEmail } from '@/app/lib/access/super-admin'
import { howMany, ok } from '@/app/lib/smart-data/db'
import { wordKey } from '@/app/lib/smart-data/value-list'
import { audit } from '@/app/lib/smart-data/requests'
import { forgetCategories } from '@/app/lib/smart-data/tools'
import { L1_SUGGESTIONS } from '@/app/lib/smart-data/l1-suggestions'
import { countryOption } from '@/app/lib/smart-data/country'
import { addToSide, addValue, allFields, Busy, chooseCountry, countryTable, getField, moveValue, preview, renameValue, resolveFlag, sendField, setActive, syncField, valuesOf } from '@/app/lib/smart-data/fields'

/* Fields and values (PRD phase 2A, 3.2), for module admins and the DRT lead. The first write of a field to HubSpot needs the Super Admin. */
const isSuper = async (staffId: string) => isSuperAdminEmail(ok(await supabaseAdmin.from('staff_members').select('email').eq('id', staffId).maybeSingle())?.email)

export const GET = (req: NextRequest) => guarded(req, 'lead', async who => {
  const q = req.nextUrl.searchParams, field = q.get('field')
  if (q.get('countries')) {
    const [t, held] = await Promise.all([countryTable(), supabaseAdmin.rpc('ld_country_counts')])
    const open = ((ok(held) ?? []) as { country: string; people: number }[]).map(c => ({ ...c, option: countryOption(c.country, t.options, t.chosen) }))
    return NextResponse.json({ options: t.options, chosen: t.chosen, open: open.filter(c => !c.option) })
  }
  if (q.get('tags')) {
    const [open, done] = await Promise.all([supabaseAdmin.rpc('ld_open_tags').limit(1000), howMany(supabaseAdmin.from('ld_contact_targets').select('id', { count: 'exact' }).eq('source', 'import').limit(1))])
    return NextResponse.json({ tags: ok(open) ?? [], done })
  }
  if (field) {
    const f = await getField(field)
    if (!f) return bad('Unknown field.', 404)
    const [values, l1] = await Promise.all([valuesOf(f.id), f.kind === 'l2' ? valuesOf('l1') : []])
    // For values without an L1: what we suggest. A person confirms.
    const suggested = f.kind !== 'l2' ? {} : Object.fromEntries(values.filter(r => !r.parent_id && r.active).flatMap(r => {
      const s = L1_SUGGESTIONS[(r.contact_value ?? r.company_value ?? '').trim()], parent = s && l1.find(x => x.active && wordKey(x.label) === wordKey(s[0]))
      return parent ? [[r.id, { id: parent.id, label: parent.label.trim(), note: s[1], workflow: s[2] }]] : []
    }))
    return NextResponse.json({ field: f, values, l1: l1.map(r => ({ id: r.id, label: r.label, active: r.active })), suggested })
  }
  const [fields, open] = await Promise.all([allFields(), supabaseAdmin.from('ld_field_values').select('field, flag, contact_state, company_state').or('flag.not.is.null,contact_state.in.(waiting,failed),company_state.in.(waiting,failed)').limit(1000)])
  const rows = ok(open) ?? [], count = (id: string, test: (r: (typeof rows)[number]) => boolean) => rows.filter(r => r.field === id && test(r)).length
  return NextResponse.json({ superAdmin: await isSuper(who.staffId), fields: fields.map(f => ({ ...f, decide: count(f.id, r => !!r.flag), waiting: count(f.id, r => [r.contact_state, r.company_state].includes('waiting')), failed: count(f.id, r => [r.contact_state, r.company_state].includes('failed')) })) })
})

export const POST = (req: NextRequest) => guarded(req, 'lead', async who => {
  const b = await req.json().catch(() => ({})) as Record<string, unknown>, me = who.staffId
  try {
    if (b.action === 'country') { const e = await chooseCountry(b.name, b.option ?? null, me); if (e) return bad(e); await audit(null, me, 'country_name', b); return NextResponse.json({ ok: true }) }
    if (b.action === 'tags') { const n = ok(await supabaseAdmin.rpc('ld_adopt_tags')); await audit(null, me, 'tags_adopted', { n }); return NextResponse.json({ ok: true, n }) }
    if (b.action === 'preview' || b.action === 'send' || b.action === 'check') {
      const f = await getField(b.field)
      if (!f) return bad('Unknown field.', 404)
      if (b.action === 'check') { await syncField(f.id); return NextResponse.json({ ok: true }) }
      if (f.kind === 'read') return bad('This field is not edited from here.')
      if (b.action === 'preview') return NextResponse.json(await preview(f))
      return NextResponse.json({ hubspot: await sendField(f.id, { staffId: me, superAdmin: await isSuper(me) }, typeof b.mark === 'string' ? b.mark : null) })
    }
    let r: { error: string } | { field?: string; id?: string; companies?: number }
    if (b.action === 'add') r = await addValue(b.field, b.label, b.parent, me)
    else if (b.action === 'rename') r = await renameValue(b.id, b.label, me)
    else if (b.action === 'move') r = await moveValue(b.id, b.parent, me)
    else if (b.action === 'active') r = await setActive(b.id, b.active === true, me)
    else if (b.action === 'side') r = await addToSide(b.id, b.side, me)
    else if (b.action === 'resolve') r = await resolveFlag(b.id, b.keep, me)
    else return bad('Unknown action.')
    if ('error' in r) return bad(r.error)
    forgetCategories()
    await audit(null, me, `value_${b.action}`, b)
    // Saved here first; then HubSpot follows. When that does not work, the value says so and nothing is lost.
    const hubspot = await sendField(r.field ?? String(b.field), { staffId: me, superAdmin: false }, null).catch(e => ({ state: 'failed' as const, why: e instanceof Error ? e.message : 'HubSpot could not be reached.' }))
    return NextResponse.json({ ok: true, companies: r.companies, hubspot })
  } catch (e) {
    if (e instanceof Busy) return bad(e.message, 409)
    if (e instanceof Error && /HubSpot/.test(e.message)) return bad(e.message, 502)
    throw e
  }
})
