/* The data worker (Railway service `data-worker`, separate from the video workers): takes one person at a time from ld_job_items.
   Never sends anything to HubSpot or to people. A killed worker's item is taken again after 5 minutes, and the paid-call ledger
   stops a call that already succeeded from being made twice. */
import { supabaseAdmin } from '@/app/lib/supabase'
import { enrich, type EnrichInput } from '@/app/lib/smart-data/engine'
import { engineDeps, savePerson } from '@/app/lib/smart-data/store'
import { checkCredits } from '@/app/lib/smart-data/credit-alerts'
import { Waiting } from '@/app/lib/smart-data/ledger'
import { handleItem, type Item, type QueueStore } from '@/app/lib/smart-data/worker-loop'

const POLL_MS = Number(process.env.DATA_WORKER_POLL_MS ?? 5000)
const CONCURRENCY = Math.max(1, Math.min(5, Number(process.env.DATA_WORKER_CONCURRENCY ?? 2)))
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms))
const items = () => supabaseAdmin.from('ld_job_items')
const must = (r: { error: { message: string } | null }) => { if (r.error) throw new Error(r.error.message) }

async function closeIfFinished(jobId: string) {
  const { count } = await items().select('id', { count: 'exact', head: true }).eq('job_id', jobId).in('status', ['queued', 'running'])
  if (count === 0) must(await supabaseAdmin.from('ld_jobs').update({ status: 'done', finished_at: new Date().toISOString() }).eq('id', jobId).in('status', ['queued', 'running']))
}

const store: QueueStore = {
  async done(item, result) {
    const r = result as { contactId: string | null; summary: unknown }
    must(await items().update({ status: 'done', result: r.summary, contact_id: r.contactId, error: null, finished_at: new Date().toISOString() }).eq('id', item.id))
    await closeIfFinished(item.job_id)
  },
  async fail(item, error) {
    must(await items().update({ status: 'failed', error, finished_at: new Date().toISOString() }).eq('id', item.id))
    await closeIfFinished(item.job_id)
  },
  async retry(item, error, delayMs, countAttempt) {
    must(await items().update({ status: 'queued', error, attempts: countAttempt ? item.attempts : item.attempts - 1, run_after: new Date(Date.now() + delayMs).toISOString() }).eq('id', item.id))
  },
  async pauseJob(jobId, why) { must(await supabaseAdmin.from('ld_jobs').update({ status: 'paused', paused_why: why }).eq('id', jobId)) },
}

async function run(item: Item) {
  const { data: job, error } = await supabaseAdmin.from('ld_jobs').select('kind, payload, created_by, event_id').eq('id', item.job_id).single()
  if (error) throw new Error(error.message)
  if (job.kind !== 'enrich') throw new Error(`Unknown job kind ${job.kind}`)
  must(await supabaseAdmin.from('ld_jobs').update({ status: 'running' }).eq('id', item.job_id).eq('status', 'queued'))
  const r = await enrich(item.input as EnrichInput, { wantsPhone: !!job.payload?.wantsPhone, staffId: job.created_by, eventId: job.event_id, jobId: item.job_id }, engineDeps())
  if ('error' in r) return { contactId: null, summary: { outcome: 'not_found', notes: [r.error] } }
  const contactId = r.fromRecords ? r.person.id ?? null : r.blocked ? null : await savePerson(r.person, job.payload?.lookupId ? 'lookup' : 'bulk')
  if (r.phonePending) throw new Waiting('Apollo is still looking for the phone number')   // what was found is saved; come back for the phone
  if (job.payload?.lookupId) must(await supabaseAdmin.from('ld_lookups').update({ result: r.outcome, contact_id: contactId }).eq('id', job.payload.lookupId))
  return { contactId, summary: { outcome: r.outcome, credits: r.credits, notes: r.notes, blocked: r.blocked ?? null } }
}

// On a deploy, finish the people in hand and take no more, so no paid answer is lost.
let stopping = false
for (const signal of ['SIGTERM', 'SIGINT'] as const) process.on(signal, () => { stopping = true })

async function loop() {
  while (!stopping) {
    try {
      const { data, error } = await supabaseAdmin.rpc('ld_claim_item')
      if (error) throw new Error(error.message)
      const item = (data as Item[] | null)?.[0]
      if (!item) { if (process.env.DATA_WORKER_ONCE) return; await sleep(POLL_MS); continue }
      const beat = setInterval(() => { void items().update({ heartbeat_at: new Date().toISOString() }).eq('id', item.id).eq('status', 'running').then(() => undefined) }, 60_000)
      try { console.log(`[data-worker] item ${item.id}: ${await handleItem(item, run, store)}`) }
      finally { clearInterval(beat) }
    } catch (e) { console.error('[data-worker] loop error:', e instanceof Error ? e.message : e); await sleep(POLL_MS) }
  }
}

const checkNow = () => void checkCredits().catch(e => console.error('[data-worker] credit check:', e instanceof Error ? e.message : e))
if (!process.env.DATA_WORKER_ONCE) { checkNow(); setInterval(checkNow, 3600_000).unref() }

console.log(`[data-worker] started (${CONCURRENCY} at a time)`)
void Promise.all(Array.from({ length: CONCURRENCY }, loop)).then(() => { console.log('[data-worker] stopped cleanly'); process.exit(0) })
