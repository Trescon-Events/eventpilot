import { supabaseAdmin } from '@/app/lib/supabase'

/* The worker's queue (video_jobs). The web app only ever ENQUEUES; the worker on Railway claims, runs and finishes. Nothing heavy runs in a request. */

export type JobKind = 'drive_import' | 'ingest' | 'transcribe' | 'identify' | 'text_pack' | 'render_preview' | 'render' | 'cue_scan' | 'youtube_upload' | 'enhance_prep' | 'shorts_plan' | 'audio_prep'
export type Job = { id: string; session_video_id: string; kind: JobKind; status: string; attempts: number }
export const MAX_ATTEMPTS = 2
/** A running job whose worker has not touched heartbeat_at for this long was lost (deploy, crash): it goes back in the queue. The worker beats
    every minute (main.ts), so a job that is merely slow — a 2-hour final, a long wait for the prep — is never taken over by a second worker. */
export const STALE_HEARTBEAT_MS = 5 * 60 * 1000
export const MAX_REQUEUES = 3

const isUniqueViolation = (e: { code?: string; message?: string } | null) => !!e && (e.code === '23505' || /duplicate key|uq_video_jobs_one_queued/.test(e.message ?? ''))

/** Queue a job. At most one QUEUED job per video and kind (a database rule): a second request while one is waiting returns the waiting one.
    A request made while the same kind is RUNNING does queue (it asks for fresh work — e.g. a new preview after the cues changed); the worker
    starts it only once the running one has finished. */
export async function enqueueJob(videoId: string, kind: JobKind): Promise<string> {
  const waiting = async () => (await supabaseAdmin.from('video_jobs').select('id').eq('session_video_id', videoId).eq('kind', kind).eq('status', 'queued').limit(1).maybeSingle()).data
  const open = await waiting(); if (open) return open.id as string
  const { data, error } = await supabaseAdmin.from('video_jobs').insert({ session_video_id: videoId, kind }).select('id').single()
  if (isUniqueViolation(error)) { const w = await waiting(); if (w) return w.id as string }   // a parallel click queued it first
  if (error) throw new Error(error.message)
  return data.id as string
}

/** Oldest queued job, claimed atomically (only the worker whose update still sees it queued gets it). Previews go first: someone at a stage
    is waiting to review one, while the other jobs run in the background (28 Nov 2026, several stages processing at once). A job whose video
    already has the same kind running waits for it. */
export async function claimNextJob(only?: { include?: JobKind[]; exclude?: JobKind[] }): Promise<Job | null> {
  let q = supabaseAdmin.from('video_jobs').select('id, session_video_id, kind').eq('status', 'queued')
  if (only?.include) q = q.in('kind', only.include)
  if (only?.exclude?.length) q = q.not('kind', 'in', `(${only.exclude.join(',')})`)
  const { data: queued } = await q.order('created_at').limit(50)
  if (!queued?.length) return null
  const { data: running } = await supabaseAdmin.from('video_jobs').select('session_video_id, kind').eq('status', 'running').in('session_video_id', [...new Set(queued.map(q => q.session_video_id as string))])
  const busy = new Set((running ?? []).map(r => `${r.session_video_id}|${r.kind}`))
  const free = queued.filter(q => !busy.has(`${q.session_video_id}|${q.kind}`))
  const next = free.find(q => q.kind === 'render_preview') ?? free[0]
  if (!next) return null
  const now = new Date().toISOString()
  const { data: got } = await supabaseAdmin.from('video_jobs').update({ status: 'running', started_at: now, heartbeat_at: now }).eq('id', next.id).eq('status', 'queued').select('id, session_video_id, kind, status, attempts').maybeSingle()
  if (!got) return null
  await supabaseAdmin.from('video_jobs').update({ attempts: (got.attempts as number) + 1 }).eq('id', got.id)
  return { ...(got as Job), attempts: (got.attempts as number) + 1 }
}

/** The worker's "still alive" signal for a running job (every minute, see main.ts). */
export async function heartbeat(jobId: string): Promise<void> {
  await supabaseAdmin.from('video_jobs').update({ heartbeat_at: new Date().toISOString() }).eq('id', jobId).eq('status', 'running')
}

/** Running jobs whose worker stopped (no heartbeat for 5 minutes) go back in the queue without using up an attempt — a deploy is not the job's
    fault. After MAX_REQUEUES lost runs (a job that keeps crashing its worker) the job fails instead. If a newer request of the same kind is
    already queued, the lost run is simply dropped. */
export async function requeueStale(): Promise<number> {
  const cutoff = new Date(Date.now() - STALE_HEARTBEAT_MS).toISOString()
  const { data: stale } = await supabaseAdmin.from('video_jobs').select('id, session_video_id, kind, attempts, requeues, heartbeat_at, started_at').eq('status', 'running')
    .or(`heartbeat_at.lt.${cutoff},and(heartbeat_at.is.null,started_at.lt.${cutoff})`)
  let n = 0
  for (const j of stale ?? []) {
    const requeues = (j.requeues as number) ?? 0
    if (requeues >= MAX_REQUEUES) {
      await failJob({ id: j.id, session_video_id: j.session_video_id, kind: j.kind, status: 'running', attempts: MAX_ATTEMPTS } as Job, `The worker stopped ${requeues + 1} times while running this — giving up. Use Retry.`)
      continue
    }
    const { error } = await supabaseAdmin.from('video_jobs').update({ status: 'queued', requeues: requeues + 1, attempts: Math.max(0, (j.attempts as number) - 1), error: 'Requeued: the worker stopped while this was running.' })
      .eq('id', j.id).eq('status', 'running')
    if (isUniqueViolation(error)) await supabaseAdmin.from('video_jobs').update({ status: 'failed', error: 'Superseded by a newer request.', finished_at: new Date().toISOString() }).eq('id', j.id)
    else if (!error) n++
  }
  return n
}

/** Appends one line in a single statement (parallel parts used to overwrite each other's lines); keeps the last 200. */
export async function logJob(jobId: string, line: string): Promise<void> {
  const { error } = await supabaseAdmin.rpc('video_job_log', { p_job: jobId, p_line: line })
  if (error) console.error('[video-worker] log failed:', error.message)
}

export async function finishJob(jobId: string): Promise<void> {
  await supabaseAdmin.from('video_jobs').update({ status: 'done', finished_at: new Date().toISOString(), error: null }).eq('id', jobId)
}

/** The jobs that move the video itself through its stages (session_videos.status). The others record their own state — render_status,
    cue_scan_status, youtube_status — and their failure must never knock an approved video back to "failed". */
export const PIPELINE_KINDS: ReadonlySet<JobKind> = new Set<JobKind>(['drive_import', 'ingest', 'transcribe', 'text_pack'])

/** A failed run goes back in the queue once; the second failure is final and the video shows the error (pipeline jobs only). */
export async function failJob(job: Job, message: string): Promise<'requeued' | 'failed'> {
  const msg = message.slice(0, 1500)
  if (job.attempts < MAX_ATTEMPTS) {
    const { error } = await supabaseAdmin.from('video_jobs').update({ status: 'queued', error: msg }).eq('id', job.id)
    if (!isUniqueViolation(error)) return 'requeued'
    // a newer request of the same kind is already waiting: this run is superseded
    await supabaseAdmin.from('video_jobs').update({ status: 'failed', error: `Superseded by a newer request. Last error: ${msg}`, finished_at: new Date().toISOString() }).eq('id', job.id)
    return 'failed'
  }
  await supabaseAdmin.from('video_jobs').update({ status: 'failed', error: msg, finished_at: new Date().toISOString() }).eq('id', job.id)
  if (PIPELINE_KINDS.has(job.kind)) await supabaseAdmin.from('session_videos').update({ status: 'failed', error: `${job.kind}: ${msg}`, updated_at: new Date().toISOString() }).eq('id', job.session_video_id)
  else await markKindFailed(job, msg)
  return 'failed'
}

/** For non-pipeline jobs: make sure their own status shows the failure (the job usually set it already; this covers a lost or crashed run). */
async function markKindFailed(job: Job, msg: string) {
  const now = new Date().toISOString()
  if (job.kind === 'render' || job.kind === 'render_preview') {
    const { data: v } = await supabaseAdmin.from('session_videos').select('render_status').eq('id', job.session_video_id).maybeSingle()
    if (v && ['queued', 'rendering', 'preview_queued', 'preview_rendering'].includes(v.render_status as string)) await supabaseAdmin.from('session_videos').update({ render_status: 'failed', render_error: msg, updated_at: now }).eq('id', job.session_video_id)
  } else if (job.kind === 'cue_scan') {
    await supabaseAdmin.from('session_videos').update({ cue_scan_status: 'failed', updated_at: now }).eq('id', job.session_video_id).in('cue_scan_status', ['queued', 'running', 'scanning'])
  } else if (job.kind === 'shorts_plan') {
    await supabaseAdmin.from('session_videos').update({ shorts_status: 'failed', shorts_error: msg, updated_at: now }).eq('id', job.session_video_id).in('shorts_status', ['queued', 'planning'])
  } else if (job.kind === 'youtube_upload') {
    await supabaseAdmin.from('session_videos').update({ youtube_status: 'failed', youtube_error: msg, updated_at: now }).eq('id', job.session_video_id).in('youtube_status', ['queued', 'uploading'])
  }
}

/** Thrown inside a job when someone cancelled it (its row is no longer 'running'): the worker stops and leaves the row as the cancel set it. */
export class JobCancelled extends Error { constructor() { super('Cancelled') ; this.name = 'JobCancelled' } }
export async function assertNotCancelled(jobId: string): Promise<void> {
  const { data } = await supabaseAdmin.from('video_jobs').select('status').eq('id', jobId).maybeSingle()
  if (data && data.status !== 'running') throw new JobCancelled()
}
