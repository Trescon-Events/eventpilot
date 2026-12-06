import { JobCancelled } from './jobs'
import { supabaseAdmin } from '@/app/lib/supabase'

/* The shorts' work queue (short_jobs): 'render' builds one short from its plan (HD masters without captions, low-res previews, covers);
   'export' burns the current captions onto a stored master — the fast path after a caption edit. Any worker replica claims them, so a
   session's shorts render side by side. Same claim / heartbeat / requeue rules as video_jobs. */

export type ShortJob = { id: string; short_id: string; kind: 'render' | 'export' | 'cover' | 'publish'; format: '9x16' | '16x9' | null; rev: number | null; attempts: number; publication_id?: string | null }
const MAX_ATTEMPTS = 2, STALE_MS = 5 * 60 * 1000
const dup = (e: { code?: string; message?: string } | null) => !!e && (e.code === '23505' || /duplicate key|uq_short_jobs_one_queued/.test(e.message ?? ''))

export async function enqueueShortJob(shortId: string, kind: ShortJob['kind'], format: ShortJob['format'] = null, rev: number | null = null): Promise<string> {
  const waiting = async () => {
    let q = supabaseAdmin.from('short_jobs').select('id').eq('short_id', shortId).eq('kind', kind).eq('status', 'queued')
    q = format ? q.eq('format', format) : q.is('format', null)
    return (await q.limit(1).maybeSingle()).data
  }
  const open = await waiting()
  if (open) { if (rev !== null) await supabaseAdmin.from('short_jobs').update({ rev }).eq('id', open.id); return open.id as string }
  const { data, error } = await supabaseAdmin.from('short_jobs').insert({ short_id: shortId, kind, format, rev }).select('id').single()
  if (dup(error)) { const w = await waiting(); if (w) return w.id as string }
  if (error) throw new Error(error.message)
  return data.id as string
}

/** The next short job, claimed atomically. Quick ones first (exports, cover text: someone is waiting), then renders taken FAIRLY across
    videos: the video with the fewest renders running goes next, oldest first within it. So when several people generate shorts at once,
    each person's clips start straight away instead of queueing behind another person's whole batch. */
export async function claimNextShortJob(kind?: ShortJob['kind']): Promise<ShortJob | null> {
  let q = supabaseAdmin.from('short_jobs').select('id, kind, created_at, session_video_shorts(session_video_id)').eq('status', 'queued')
  if (kind) q = q.eq('kind', kind)
  const { data: queued } = await q.order('created_at').limit(100)
  if (!queued?.length) return null
  const vid = (r: { session_video_shorts?: unknown }) => {
    const e = r.session_video_shorts as { session_video_id?: string } | Array<{ session_video_id?: string }> | null | undefined
    return (Array.isArray(e) ? e[0]?.session_video_id : e?.session_video_id) ?? ''
  }
  const busy = new Map<string, number>()
  if (queued.some(r => r.kind === 'render')) {
    const { data: running } = await supabaseAdmin.from('short_jobs').select('session_video_shorts(session_video_id)').eq('status', 'running').eq('kind', 'render')
    for (const r of running ?? []) busy.set(vid(r), (busy.get(vid(r)) ?? 0) + 1)
  }
  const renders = queued.filter(r => r.kind === 'render').sort((a, b) => (busy.get(vid(a)) ?? 0) - (busy.get(vid(b)) ?? 0) || String(a.created_at).localeCompare(String(b.created_at)))
  for (const next of [...queued.filter(r => r.kind !== 'render'), ...renders]) {
    const now = new Date().toISOString()
    const { data: got } = await supabaseAdmin.from('short_jobs').update({ status: 'running', started_at: now, heartbeat_at: now }).eq('id', next.id).eq('status', 'queued')
      .select('id, short_id, kind, format, rev, attempts, publication_id').maybeSingle()
    if (!got) continue
    await supabaseAdmin.from('short_jobs').update({ attempts: (got.attempts as number) + 1 }).eq('id', got.id)
    return { ...(got as ShortJob), attempts: (got.attempts as number) + 1 }
  }
  return null
}

export async function shortHeartbeat(id: string): Promise<void> { await supabaseAdmin.from('short_jobs').update({ heartbeat_at: new Date().toISOString() }).eq('id', id).eq('status', 'running') }
export async function finishShortJob(id: string): Promise<void> { await supabaseAdmin.from('short_jobs').update({ status: 'done', finished_at: new Date().toISOString(), error: null }).eq('id', id) }

/** One retry, then the short (render) or the export shows the error. */
export async function failShortJob(job: ShortJob, message: string): Promise<'requeued' | 'failed'> {
  const msg = message.slice(0, 1500)
  if (job.attempts < MAX_ATTEMPTS) {
    const { error } = await supabaseAdmin.from('short_jobs').update({ status: 'queued', error: msg }).eq('id', job.id)
    if (!dup(error)) return 'requeued'
  }
  await supabaseAdmin.from('short_jobs').update({ status: 'failed', error: msg, finished_at: new Date().toISOString() }).eq('id', job.id)
  if (job.kind === 'publish' && job.publication_id) await supabaseAdmin.from('short_publications').update({ status: 'failed', error: msg, updated_at: new Date().toISOString() }).eq('id', job.publication_id)
  if (job.kind === 'render') await supabaseAdmin.from('session_video_shorts').update({ status: 'failed', error: msg, updated_at: new Date().toISOString() }).eq('id', job.short_id)
  return 'failed'
}

/** Lost runs (no heartbeat for 5 minutes: deploy, crash) go back in the queue. */
export async function requeueStaleShortJobs(): Promise<number> {
  const cutoff = new Date(Date.now() - STALE_MS).toISOString()
  const { data } = await supabaseAdmin.from('short_jobs').select('id').eq('status', 'running').lt('heartbeat_at', cutoff)
  let n = 0
  for (const j of data ?? []) {
    const { error } = await supabaseAdmin.from('short_jobs').update({ status: 'queued', error: 'Requeued: the worker stopped while this was running.' }).eq('id', j.id).eq('status', 'running')
    if (dup(error)) await supabaseAdmin.from('short_jobs').update({ status: 'failed', error: 'Superseded by a newer request.', finished_at: new Date().toISOString() }).eq('id', j.id)
    else if (!error) n++
  }
  return n
}

export async function logShortJob(id: string, line: string): Promise<void> {
  const { data } = await supabaseAdmin.from('short_jobs').select('log').eq('id', id).maybeSingle()
  const log = [...(((data?.log as Array<{ at: string; line: string }> | null) ?? [])), { at: new Date().toISOString(), line }].slice(-50)
  await supabaseAdmin.from('short_jobs').update({ log }).eq('id', id)
}

/** For a running short job: stop when someone cancelled it (see JobCancelled in jobs.ts). */
export async function assertShortNotCancelled(id: string): Promise<void> {
  const { data } = await supabaseAdmin.from('short_jobs').select('status').eq('id', id).maybeSingle()
  if (data && data.status !== 'running') throw new JobCancelled()
}
