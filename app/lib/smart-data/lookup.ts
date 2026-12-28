// A single lookup: check the daily limit, run the engine, keep the result.
import { supabaseAdmin } from '@/app/lib/supabase'
import { enrich, queryFrom, type EnrichInput, type EnrichResult } from './engine'
import { engineDeps, savePerson } from './store'
import { dayStart, getSettings } from './settings'

export async function lookupsLeft(staffId: string) {
  const s = await getSettings()
  const since = dayStart()
  const count = async (phone: boolean) => (await supabaseAdmin.from('ld_lookups').select('id', { count: 'exact', head: true }).eq('staff_id', staffId).eq('wants_phone', phone).gte('created_at', since)).count ?? 0
  const [used, phonesUsed] = await Promise.all([count(false), count(true)])
  return { lookups: Math.max(0, s.lookupsPerDay - used), phones: Math.max(0, s.phonesPerDay - phonesUsed) }
}

/* Apollo's phone answer can take minutes. The data worker collects it, using the same paid request. */
async function collectLater(staffId: string, lookupId: string, input: EnrichInput) {
  const { data: job, error } = await supabaseAdmin.from('ld_jobs').insert({ kind: 'enrich', payload: { wantsPhone: true, lookupId }, created_by: staffId }).select('id').single()
  if (error) throw new Error(error.message)
  const { error: itemError } = await supabaseAdmin.from('ld_job_items').insert({ job_id: job.id, seq: 1, input, run_after: new Date(Date.now() + 15_000).toISOString() })
  if (itemError) throw new Error(itemError.message)
}

/** Has the phone arrived for this person's own lookup? */
export async function lookupPhones(staffId: string, lookupId: string): Promise<{ waiting: boolean; phones: { phone: string; kind: string; doNotCall: boolean; source: string }[] } | null> {
  const { data, error } = await supabaseAdmin.from('ld_lookups').select('result, contact_id').eq('id', lookupId).eq('staff_id', staffId).maybeSingle()
  if (error) throw new Error(error.message)
  if (!data) return null
  const { data: phones } = data.contact_id ? await supabaseAdmin.from('ld_phones').select('phone, kind, do_not_call, source').eq('contact_id', data.contact_id) : { data: [] }
  return { waiting: data.result === null, phones: (phones ?? []).map(p => ({ phone: p.phone, kind: p.kind ?? 'unknown', doNotCall: p.do_not_call, source: p.source })) }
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
    const contactId = result.fromRecords ? result.person.id ?? null : result.blocked ? null : await savePerson(result.person, 'lookup')
    if (result.phonePending) await collectLater(staffId, lookupId, input)
    await supabaseAdmin.from('ld_lookups').update({ result: result.phonePending ? null : result.outcome, contact_id: contactId, from_records: result.fromRecords }).eq('id', lookupId)
    return { ...result, lookupId, left: await lookupsLeft(staffId) }
  } catch (e) {
    await supabaseAdmin.from('ld_lookups').update({ result: 'error' }).eq('id', lookupId)
    throw e
  }
}
