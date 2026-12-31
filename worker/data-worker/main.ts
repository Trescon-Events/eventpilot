/* The data worker (Railway service `data-worker`, separate from the video workers): takes one piece of work at a time from ld_job_items: a person to
   enrich, a list to read, a website to find, or a HubSpot step.
   It writes to HubSpot only for a request its requester has approved. A killed worker's item is taken again after 5 minutes, and the paid-call ledger
   stops a call that already succeeded from being made twice. */
import { supabaseAdmin } from '@/app/lib/supabase'
import { enrich, type EnrichInput } from '@/app/lib/smart-data/engine'
import { engineDeps, saveResult } from '@/app/lib/smart-data/store'
import { collectLatePhones } from '@/app/lib/smart-data/late-phones'
import { ranOut } from '@/app/lib/credits/service'
import { Waiting } from '@/app/lib/smart-data/ledger'
import { handleItem, type Item, type QueueStore } from '@/app/lib/smart-data/worker-loop'
import { checkHubspot, enrichPerson, sendHubspot, undoHubspot } from '@/app/lib/smart-data/request-work'
import { findOneWebsite, readSource, sourceFinished } from '@/app/lib/smart-data/sources'
import { advance, leadId, loadRequest, sweepRequests } from '@/app/lib/smart-data/requests'
import { tell } from '@/app/lib/smart-data/request-tell'
import { nightlyFields } from '@/app/lib/smart-data/fields'
import { weeklyProviderCheck } from '@/app/lib/smart-data/provider-check'
import { suggestLinks } from '@/app/lib/smart-data/event-targets'
import { proposeCleanup, runApproved } from '@/app/lib/smart-data/cleanup'

const POLL_MS = Number(process.env.DATA_WORKER_POLL_MS ?? 5000)
const CONCURRENCY = Math.max(1, Math.min(8, Number(process.env.DATA_WORKER_CONCURRENCY ?? 4)))
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms))
const items = () => supabaseAdmin.from('ld_job_items')
const must = (r: { error: { message: string } | null }) => { if (r.error) throw new Error(r.error.message) }

async function closeIfFinished(jobId: string) {
  const open = await items().select('id').eq('job_id', jobId).in('status', ['queued', 'running']).limit(1)
  if (open.error || open.data.length) return
  await sourceFinished(jobId)
  const closed = await supabaseAdmin.from('ld_jobs').update({ status: 'done', finished_at: new Date().toISOString() }).eq('id', jobId).in('status', ['queued', 'running']).select('request_id')
  must(closed)
  const request = closed.data?.[0]?.request_id
  if (request) await advance(request).catch(e => console.error('[data-worker] advance:', e instanceof Error ? e.message : e))   // the sweep tries again within a minute
}

/** A worker killed between finishing the last person and closing the job leaves it open; close it here, then move requests on. */
async function sweep() {
  const open = await supabaseAdmin.from('ld_jobs').select('id').in('status', ['queued', 'running']).order('created_at').limit(500)
  must(open)
  for (const j of open.data ?? []) await closeIfFinished(j.id)
  await sweepRequests()
}

const store: QueueStore = {
  async done(item, result) {
    const r = result as { contactId: string | null; summary: unknown }
    must(await items().update({ status: 'done', result: r.summary, contact_id: r.contactId, error: null, finished_at: new Date().toISOString() }).eq('id', item.id))
    await closeIfFinished(item.job_id)
  },
  async fail(item, error) {
    if (item.input.personId) must(await supabaseAdmin.from('ld_request_people').update({ status: 'needs_completion', reasons: ['error'], notes: [error] }).eq('id', item.input.personId).eq('status', 'enriching'))
    must(await items().update({ status: 'failed', error, finished_at: new Date().toISOString() }).eq('id', item.id))
    await closeIfFinished(item.job_id)
  },
  async retry(item, error, delayMs, countAttempt) {
    must(await items().update({ status: 'queued', error, attempts: countAttempt ? item.attempts : item.attempts - 1, run_after: new Date(Date.now() + delayMs).toISOString() }).eq('id', item.id))
  },
  async pauseJob(jobId, why, tool) {
    const r = await supabaseAdmin.from('ld_jobs').update({ status: 'paused', paused_why: why }).eq('id', jobId).in('status', ['queued', 'running']).select('request_id')
    must(r)
    if (tool) await ranOut(tool).catch(e => console.error('[data-worker] credit warning:', e instanceof Error ? e.message : e))
    const request = r.data?.[0]?.request_id && await loadRequest(r.data[0].request_id)
    if (request) await tell([request.assignee_id, await leadId()], request, 'Data request paused', `${why}. Press Resume on the request once this is sorted out.`)
  },
}

async function run(item: Item) {
  const { data: job, error } = await supabaseAdmin.from('ld_jobs').select('kind, payload, created_by, event_id').eq('id', item.job_id).single()
  if (error) throw new Error(error.message)
  must(await supabaseAdmin.from('ld_jobs').update({ status: 'running' }).eq('id', item.job_id).eq('status', 'queued'))
  const requestId = item.input.requestId as string
  if (job.kind === 'hubspot_check') return { contactId: null, summary: await checkHubspot(requestId) }
  if (job.kind === 'hubspot_send') return { contactId: null, summary: await sendHubspot(requestId, () => stopping) }
  if (job.kind === 'hubspot_undo') return { contactId: null, summary: await undoHubspot(requestId) }
  if (job.kind === 'read') return { contactId: null, summary: await readSource(item.input as { sourceId: string }, item.job_id) }
  if (job.kind === 'websites') return { contactId: null, summary: await findOneWebsite(item.input.companyId as string, requestId, { staffId: job.created_by, jobId: item.job_id }) }
  if (job.kind !== 'enrich') throw new Error(`Unknown job kind ${job.kind}`)
  if (item.input.personId) return enrichPerson(item.input.personId as string, { id: item.job_id, staffId: job.created_by })
  const r = await enrich(item.input as EnrichInput, { wantsPhone: !!job.payload?.wantsPhone, staffId: job.created_by, eventId: job.event_id, jobId: item.job_id }, engineDeps())
  if ('error' in r) return { contactId: null, summary: { outcome: 'not_found', notes: [r.error] } }
  const contactId = await saveResult(r, 'bulk')
  if (r.phonePending) throw new Waiting('Apollo is still looking for the phone number')   // what was found is saved; come back for the phone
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

/* Side jobs, one run of each at a time. */
function every(ms: number, name: string, job: () => Promise<unknown>) {
  let running = false
  const go = () => { if (running || stopping) return; running = true; void job().catch(e => console.error(`[data-worker] ${name}:`, e instanceof Error ? e.message : e)).finally(() => { running = false }) }
  go(); setInterval(go, ms).unref()
}
if (!process.env.DATA_WORKER_ONCE) { every(30_000, 'late phones', () => collectLatePhones()); every(60_000, 'requests', sweep); every(3600_000, 'clean-up proposal', proposeCleanup); every(3600_000, 'dropdown values', async () => { await nightlyFields(); await suggestLinks() }); every(3600_000, 'provider fields', () => weeklyProviderCheck()); every(60_000, 'clean-up', () => runApproved(() => stopping)) }

console.log(`[data-worker] started (${CONCURRENCY} at a time)`)
void Promise.all(Array.from({ length: CONCURRENCY }, loop)).then(() => { console.log('[data-worker] stopped cleanly'); process.exit(0) })
