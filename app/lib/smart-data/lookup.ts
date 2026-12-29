// A single lookup: check the daily limit, run the engine, keep the result.
import { howMany } from './db'
import { supabaseAdmin } from '@/app/lib/supabase'
import { enrich, queryFrom, type EnrichInput, type EnrichResult, type Outcome } from './engine'
import { linkedinKey } from './normalize'
import { engineDeps, ledgerStore, saveResult } from './store'
import { dayStart, getSettings } from './settings'

export async function lookupsLeft(staffId: string) {
  const s = await getSettings()
  const since = dayStart()
  const count = (phone: boolean) => howMany(supabaseAdmin.from('ld_lookups').select('id', { count: 'exact' }).eq('staff_id', staffId).eq('wants_phone', phone).gte('created_at', since).limit(1))
  const [used, phonesUsed] = await Promise.all([count(false), count(true)])
  return { lookups: Math.max(0, s.lookupsPerDay - used), phones: Math.max(0, s.phonesPerDay - phonesUsed) }
}

/** Has the phone arrived for this person's own lookup? The data worker collects it (late-phones.ts). */
export async function lookupPhones(staffId: string, lookupId: string): Promise<{ waiting: boolean; outcome: Outcome | null; phones: { phone: string; kind: string; doNotCall: boolean; source: string }[] } | null> {
  const { data, error } = await supabaseAdmin.from('ld_lookups').select('result, contact:ld_contacts(linkedin_url)').eq('id', lookupId).eq('staff_id', staffId).maybeSingle()
  if (error) throw new Error(error.message)
  if (!data) return null
  const link = (data.contact as unknown as { linkedin_url: string | null } | null)?.linkedin_url
  if (!link) return { waiting: false, outcome: data.result, phones: [] }
  const open = await ledgerStore.live(`apollo:phone:li:${linkedinKey(link)}`)
  return { waiting: open?.status === 'pending', outcome: data.result, phones: (await engineDeps().records({ linkedinUrl: link }))?.phones ?? [] }
}

export async function runLookup(staffId: string, input: EnrichInput, wantsPhone: boolean): Promise<(EnrichResult & { lookupId: string; left: { lookups: number; phones: number } }) | { error: string; status: number }> {
  const parsed = queryFrom(input)
  if ('error' in parsed) return { error: parsed.error, status: 400 }
  const s = await getSettings()
  const { data: lookupId, error } = await supabaseAdmin.rpc('ld_claim_lookup', { p_staff: staffId, p_input: input, p_wants_phone: wantsPhone, p_limit: s.lookupsPerDay, p_phone_limit: s.phonesPerDay, p_day_start: dayStart() })
  if (error) throw new Error(error.message)
  if (!lookupId) return { error: wantsPhone ? `You have used today's ${s.phonesPerDay} phone lookups.` : `You have used today's ${s.lookupsPerDay} lookups.`, status: 429 }
  try {
    const result = await enrich(input, { wantsPhone, staffId }, engineDeps())
    if ('error' in result) return { error: result.error, status: 400 }
    const contactId = await saveResult(result, 'lookup')
    await supabaseAdmin.from('ld_lookups').update({ result: result.outcome, contact_id: contactId, from_records: result.fromRecords }).eq('id', lookupId)
    return { ...result, lookupId, left: await lookupsLeft(staffId) }
  } catch (e) {
    await supabaseAdmin.from('ld_lookups').update({ result: 'error' }).eq('id', lookupId)
    throw e
  }
}
