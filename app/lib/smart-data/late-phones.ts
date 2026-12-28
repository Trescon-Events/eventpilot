import { supabaseAdmin } from '@/app/lib/supabase'
import { outcomeOf } from './engine'
import { paidLater, OutOfCredits, Uncertain, Waiting, type LedgerStore } from './ledger'
import { linkedinUrl } from './normalize'
import { liveProviders, type FoundPhone } from './providers'
import { engineDeps, ledgerStore, savePerson } from './store'

/* Apollo can take minutes, sometimes hours, to send a phone number. Run by the data worker: it reads the paid-call log itself,
   so an answer is collected and kept even if the lookup that paid for it was cut off. Never starts a paid request. */
export async function collectLatePhones(now = Date.now()): Promise<number> {
  const since = (ms: number) => new Date(now - ms).toISOString()
  const { data, error } = await supabaseAdmin.from('ld_credit_log').select('call_key, created_at').eq('provider', 'apollo').eq('operation', 'phone').eq('status', 'pending').eq('superseded', false)
    .not('provider_ref', 'is', null).lt('created_at', since(45_000)).order('created_at', { ascending: false }).limit(50)
  if (error) throw new Error(error.message)
  const oldOnesToo = new Date(now).getUTCMinutes() % 10 === 0   // after 10 minutes, ask only every 10 minutes
  let collected = 0
  for (const row of data) {
    if (!oldOnesToo && now - Date.parse(row.created_at) > 600_000) continue
    try {
      const link = linkedinUrl(row.call_key.replace(/^apollo:phone:li:/, ''))
      let id: string | null = null
      // The number is saved before the paid request is closed, so a stop in between only means it is read again.
      const store: LedgerStore = { ...ledgerStore, async finish(rowId, patch) {
        if (patch.status === 'ok') id = await savePerson({ linkedinUrl: link, phones: (patch.response as FoundPhone[]).map(p => ({ ...p, source: 'apollo' })) }, 'lookup')
        await ledgerStore.finish(rowId, patch)
      } }
      await paidLater<FoundPhone[]>(store, { provider: 'apollo', operation: 'phone', callKey: row.call_key }, async () => { throw new Waiting('Already asked') }, liveProviders().apolloPhoneResult, [], { now })
      const person = id && await engineDeps().records({ linkedinUrl: link })
      if (person) {
        const { error: e } = await supabaseAdmin.from('ld_lookups').update({ result: outcomeOf(person, true) }).eq('contact_id', id).eq('wants_phone', true).gte('created_at', since(2 * 864e5))
        if (e) throw new Error(e.message)
      }
      collected++
    } catch (e) {
      if (!(e instanceof Waiting || e instanceof OutOfCredits || e instanceof Uncertain)) console.error('[smart-data] late phone:', e instanceof Error ? e.message : e)
    }
  }
  return collected
}
