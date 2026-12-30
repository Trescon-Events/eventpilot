import { NextRequest, NextResponse } from 'next/server'
import { requireSmartData } from '@/app/lib/smart-data/access'
import { tagLookup } from '@/app/lib/smart-data/targets'
import { lookupPhones, lookupsLeft, runLookup } from '@/app/lib/smart-data/lookup'
import { supabaseAdmin } from '@/app/lib/supabase'

/* GET: lookups left today and this person's own history; with ?id=, whether a late phone number has arrived. POST: look one person up for an event and target; with action "tag", add another event to someone just looked up. */
export async function GET(req: NextRequest) {
  const who = await requireSmartData(req, 'lookup')
  if ('error' in who) return who.error
  const id = req.nextUrl.searchParams.get('id')
  if (id) {
    const r = /^[0-9a-f-]{36}$/i.test(id) ? await lookupPhones(who.staffId, id) : null
    return r ? NextResponse.json(r) : NextResponse.json({ error: 'Not found.' }, { status: 404 })
  }
  const [left, history] = await Promise.all([
    lookupsLeft(who.staffId),
    supabaseAdmin.from('ld_lookups').select('id, input, result, wants_phone, created_at, event:events(name), umbrella:event_umbrellas(name)').eq('staff_id', who.staffId).order('created_at', { ascending: false }).limit(30),
  ])
  if (history.error) return NextResponse.json({ error: history.error.message }, { status: 500 })
  return NextResponse.json({ left, history: history.data })
}

export async function POST(req: NextRequest) {
  const who = await requireSmartData(req, 'lookup')
  if ('error' in who) return who.error
  const b = await req.json().catch(() => ({}))
  const text = (v: unknown) => (typeof v === 'string' ? v.trim().slice(0, 300) : undefined)
  try {
    if (b.action === 'tag') { const t = await tagLookup(who, String(b.lookupId ?? ''), b.targets); return NextResponse.json(t, { status: 'error' in t ? 400 : 200 }) }
    const r = await runLookup(who, { linkedinUrl: text(b.linkedinUrl), firstName: text(b.firstName), lastName: text(b.lastName), company: text(b.company) }, b.wantsPhone === true, b.targets)
    if ('status' in r) return NextResponse.json({ error: r.error }, { status: r.status })
    return NextResponse.json(r)
  } catch (e) {
    console.error('[smart-data lookup]', e)
    return NextResponse.json({ error: 'The lookup failed. Nothing already paid for will be bought again.' }, { status: 500 })
  }
}
