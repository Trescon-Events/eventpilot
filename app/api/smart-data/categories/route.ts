import { NextRequest, NextResponse } from 'next/server'
import { bad, guarded } from '@/app/lib/smart-data/guarded'
import { supabaseAdmin } from '@/app/lib/supabase'
import { ok } from '@/app/lib/smart-data/db'
import { audit } from '@/app/lib/smart-data/requests'
import { forgetCategories } from '@/app/lib/smart-data/tools'
import { hubspotCall } from '@/app/lib/hubspot/crm-client'

/* The L1/L2 list. The DRT lead manages it; every change is logged and applies everywhere here. HubSpot's own list is not changed. */
export const GET = (req: NextRequest) => guarded(req, 'lead', async () => NextResponse.json({ categories: ok(await supabaseAdmin.from('ld_categories').select('l1, l2, hubspot_l2, active').order('l1').order('l2')) }))

async function inHubspot(l2: string): Promise<string | null> {
  const r = await hubspotCall('GET', '/crm/v3/properties/contacts/sub_industry_l2')
  if (r.status >= 300) throw new Error(`HubSpot failed (${r.status})`)
  return (r.body.options as { value: string; label: string }[]).find(o => o.value === l2 || o.label === l2)?.value ?? null
}
export const POST = (req: NextRequest) => guarded(req, 'lead', async who => {
  const b = await req.json().catch(() => ({})) as Record<string, unknown>, t = (k: string) => String(b[k] ?? '').trim().slice(0, 120), l2 = t('l2'), table = () => supabaseAdmin.from('ld_categories')
  const had = ok(await table().select('l1, l2, active').eq('l2', l2).maybeSingle())
  let companies: number | undefined
  if (b.action === 'add') {
    if (!l2 || !t('l1')) return bad('Give the L1 and the L2.')
    if (had) return bad('This L2 is already in the list.')
    ok(await table().insert({ l1: t('l1'), l2, hubspot_l2: await inHubspot(l2) }))
  } else if (!had) return bad('This L2 is not in the list.')
  else if (b.action === 'active') ok(await table().update({ active: b.active === true }).eq('l2', l2))
  else if (b.action === 'move') { if (!t('l1')) return bad('Give the L1.'); ok(await table().update({ l1: t('l1') }).eq('l2', l2)) }
  else if (b.action === 'rename') {   // to a new name, or into another L2 (a merge)
    const to = t('to')
    if (!to || to === l2) return bad('Give the new name.')
    companies = ok(await supabaseAdmin.rpc('ld_change_category', { p_from: l2, p_to: to })) as number
    ok(await table().update({ hubspot_l2: await inHubspot(to) }).eq('l2', to))
  } else return bad('Unknown action.')
  forgetCategories()
  await audit(null, who.staffId, 'category', { ...b, was: had, companies })
  return NextResponse.json({ ok: true, companies })
})
