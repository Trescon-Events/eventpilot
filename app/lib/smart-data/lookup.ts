// A single lookup: check the daily limit, run the engine, keep the result.
import { howMany } from './db'
import { supabaseAdmin } from '@/app/lib/supabase'
import { enrich, queryFrom, type EnrichInput, type EnrichResult, type Outcome } from './engine'
import { linkedinKey } from './normalize'
import { engineDeps, ledgerStore, saveResult } from './store'
import { dayStart, getSettings } from './settings'
import { findPlace, type Kind } from './event-targets'
import { askForTarget } from './requests'
import { aboutPerson, applyLookup, checkTags, companyEvents, confirmedFor, noteLookup, type About } from './targets'
import type { Abilities } from './roles'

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

export type LookupResult = EnrichResult & {
  lookupId: string; about: About | null; /** others at this company are tagged for these */ colleagues: { kind: Kind; id: string }[]
  /** a chosen target is not set up yet, so its tag waits */ waiting: boolean; left: { lookups: number; phones: number }
}
export async function runLookup(who: { staffId: string; can: Abilities }, input: EnrichInput, wantsPhone: boolean, wanted: unknown): Promise<LookupResult | { error: string; status: number }> {
  const staffId = who.staffId
  const parsed = queryFrom(input)
  if ('error' in parsed) return { error: parsed.error, status: 400 }
  // An event and a target come first: without them nothing is looked up, and nothing is paid.
  const tags = await checkTags(who, wanted)
  if ('error' in tags) return { error: tags.error, status: 400 }
  const s = await getSettings()
  const { data: lookupId, error } = await supabaseAdmin.rpc('ld_claim_lookup', { p_staff: staffId, p_input: input, p_wants_phone: wantsPhone, p_limit: s.lookupsPerDay, p_phone_limit: s.phonesPerDay, p_day_start: dayStart() })
  if (error) throw new Error(error.message)
  if (!lookupId) return { error: wantsPhone ? `You have used today's ${s.phonesPerDay} phone lookups.` : `You have used today's ${s.lookupsPerDay} lookups.`, status: 429 }
  try {
    await noteLookup(lookupId, tags)
    const result = await enrich(input, { wantsPhone, staffId, eventId: tags[0].kind === 'event' ? tags[0].id : null }, engineDeps())
    if ('error' in result) return { error: result.error, status: 400 }
    const contactId = await saveResult(result, 'lookup')
    await supabaseAdmin.from('ld_lookups').update({ result: result.outcome, contact_id: contactId, from_records: result.fromRecords }).eq('id', lookupId)
    // The person was found and paid for: trouble with a tag must not hide them. The tag is kept, and given later.
    const more = { about: null as About | null, colleagues: [] as { kind: Kind; id: string }[], waiting: false }
    if (contactId && (result.outcome === 'found' || result.outcome === 'partly_found')) try {
      more.waiting = true; more.about = await aboutPerson(contactId, lookupId)
      more.waiting = (await applyLookup(lookupId)) < tags.length
      if (more.waiting) for (const t of tags) if (!(await confirmedFor(t.kind, t.id, t.field)).length) await askForTarget(t, (await findPlace(t.kind, t.id))?.name ?? 'An event', { lookupId })
      const company = result.person.company?.name
      if (company) more.colleagues = (await companyEvents(company)).filter(e => !tags.some(t => t.id === e.id))
    } catch (e) { console.error('[smart-data lookup tags]', e) }
    return { ...result, ...more, lookupId, left: await lookupsLeft(staffId) }
  } catch (e) {
    await supabaseAdmin.from('ld_lookups').update({ result: 'error' }).eq('id', lookupId)
    throw e
  }
}
