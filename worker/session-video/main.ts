import { runYoutubeUpload } from './youtube-upload'
import { claimNextJob, failJob, finishJob, heartbeat, JobCancelled, logJob, requeueStale } from '@/app/lib/session-videos/jobs'
import { claimNextCreativeJob, failCreativeJob, finishCreativeJob, requeueStaleCreativeJobs } from '@/app/lib/lower-thirds/jobs'
import { asJob } from './ffmpeg-utils'
import { runDriveImport } from './drive-import'
import { runIngest } from './ingest'
import { runTranscribe } from './transcribe'
import { runIdentify } from './identify'
import { runTextPack } from './text-pack'
import { runLowerThirdJob } from './lower-third-render'
import { runRenderPreview } from './render-preview'
import { runRender } from './render'
import { runCueScan } from './cue-scan'
import { runEnhancePrep } from './enhance-prep'
import { runAudioPrep } from './audio-prep'
import { getYoutubeClient } from '@/app/lib/youtube/oauth'
import { runShortsPlan } from './shorts-plan'
import { runShortCover, runShortExport, runShortRender } from './shorts-render'
import { runShortPublish } from './short-publish'
import { claimNextShortJob, failShortJob, finishShortJob, logShortJob, requeueStaleShortJobs, shortHeartbeat } from '@/app/lib/session-videos/short-jobs'

/* The session video worker (a second Railway service from this repo, see worker/session-video/Dockerfile): polls video_jobs and creative_render_jobs and runs up to VIDEO_WORKER_CONCURRENCY jobs at once (default 2: much of
   a render is single-threaded filtering, so two jobs use the machine far better than one). Never publishes or sends anything, except that a finished
   final is uploaded to YouTube as UNLISTED (render.ts) for the approval rounds. */

const POLL_MS = Number(process.env.VIDEO_WORKER_POLL_MS ?? 5000)
const CONCURRENCY = Math.max(1, Math.min(4, Number(process.env.VIDEO_WORKER_CONCURRENCY ?? 2)))
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms))
/** VIDEO_WORKER_ROLE splits the work over two Railway services from this repo: 'full' = the full session videos only, 'shorts' = short clips
    only (planning, renders, HD exports), 'all' (default) = everything. A separate shorts service keeps a batch of shorts from slowing a
    producer's full-video preview or final. */
const ROLE = (['full', 'shorts', 'all'] as const).find(r => r === process.env.VIDEO_WORKER_ROLE) ?? 'all'
const VIDEO_KINDS = ROLE === 'shorts' ? { include: ['shorts_plan' as const] } : ROLE === 'full' ? { exclude: ['shorts_plan' as const] } : undefined

/** Startup check: can this service read the stored YouTube app credentials (needs OAUTH_TOKEN_ENCRYPTION_KEY, same as the web app)? */
async function checkYoutube() {
  try { console.log(`[video-worker] YouTube credentials readable: ${(await getYoutubeClient()) ? 'yes' : 'NO — set OAUTH_TOKEN_ENCRYPTION_KEY on this service'}`) }
  catch (e) { console.log(`[video-worker] YouTube credentials check failed: ${e instanceof Error ? e.message : String(e)}`) }
}

async function main() {
  console.log(`[video-worker] started (${CONCURRENCY} at a time, role: ${ROLE})`)
  await checkYoutube()
  await Promise.all([...Array.from({ length: CONCURRENCY }, (_, i) => loop(i)), ...(ROLE === 'full' ? [] : [exportLoop()])])
}

/** Quick short-clip work gets a slot of its own — HD downloads (one caption pass over a stored master) and cover-text changes (a redraw of a
    kept frame) — so a producer never waits behind a batch of renders. */
async function exportLoop() {
  for (;;) {
    try {
      const sj = (await claimNextShortJob('export')) ?? (await claimNextShortJob('cover')) ?? (await claimNextShortJob('publish'))
      if (!sj) { if (process.env.VIDEO_WORKER_ONCE) return; await sleep(POLL_MS); continue }
      console.log(`[video-worker] quick-slot short/${sj.kind} ${sj.format ?? ''} ${sj.short_id}`)
      const beat = setInterval(() => { shortHeartbeat(sj.id).catch(() => undefined) }, 60_000)
      try { await asJob(() => (sj.kind === 'cover' ? runShortCover(sj) : sj.kind === 'publish' ? runShortPublish(sj) : runShortExport(sj))); await finishShortJob(sj.id) }
      catch (e) { const msg = e instanceof Error ? e.message : String(e); await logShortJob(sj.id, `Failed: ${msg}`).catch(() => undefined); console.log(`[video-worker] ${await failShortJob(sj, msg)}`) }
      finally { clearInterval(beat) }
    } catch (e) { console.error('[video-worker] export loop error:', e instanceof Error ? e.message : e); await sleep(POLL_MS) }
  }
}

async function loop(slot: number) {
  let lastSweep = slot === 0 ? 0 : Infinity   // only one loop sweeps stale jobs
  for (;;) {
    try {
      if (Date.now() - lastSweep > 2 * 60_000) {
        lastSweep = Date.now()
        const n = await requeueStale(); if (n) console.log(`[video-worker] requeued ${n} stale video job(s)`)
        const m = await requeueStaleCreativeJobs(); if (m) console.log(`[video-worker] requeued ${m} stale creative job(s)`)
        const k = await requeueStaleShortJobs(); if (k) console.log(`[video-worker] requeued ${k} stale short job(s)`)
      }
      // Try a video job first; fall through to creative jobs if none queued
      const job = await claimNextJob(VIDEO_KINDS)
      if (job) {
        console.log(`[video-worker] #${slot} ${job.kind} ${job.session_video_id} (attempt ${job.attempts})`)
        // "Still alive" every minute: a job without a heartbeat for 5 minutes is treated as lost (deploy, crash) and queued again.
        const beat = setInterval(() => { heartbeat(job.id).catch(() => undefined) }, 60_000)
        try {
          await asJob(async () => {
          if (job.kind === 'drive_import') await runDriveImport(job)
          else if (job.kind === 'ingest') await runIngest(job)
          else if (job.kind === 'transcribe') await runTranscribe(job)
          else if (job.kind === 'identify') await runIdentify(job)
          else if (job.kind === 'text_pack') await runTextPack(job)
          else if (job.kind === 'render_preview') await runRenderPreview(job)
          else if (job.kind === 'render') await runRender(job)
          else if (job.kind === 'cue_scan') await runCueScan(job)
          else if (job.kind === 'youtube_upload') await runYoutubeUpload(job)
          else if (job.kind === 'enhance_prep') await runEnhancePrep(job)
          else if (job.kind === 'audio_prep') await runAudioPrep(job)
          else if (job.kind === 'shorts_plan') await runShortsPlan(job)
          else throw new Error(`Unknown job kind ${job.kind}`)
          })
          await finishJob(job.id); console.log(`[video-worker] ${job.kind} done`)
        } catch (e) {
          if (e instanceof JobCancelled) { console.log(`[video-worker] ${job.kind} cancelled`); continue }
          const msg = e instanceof Error ? e.message : String(e)
          console.error(`[video-worker] ${job.kind} failed:`, msg)
          await logJob(job.id, `Failed: ${msg}`).catch(() => undefined)
          console.log(`[video-worker] ${await failJob(job, msg)}`)
        } finally { clearInterval(beat) }
        continue
      }
      // Shorts: one job per short (render) or per download (export), so a session's shorts spread over every replica.
      const sj = ROLE === 'full' ? null : await claimNextShortJob()
      if (sj) {
        console.log(`[video-worker] #${slot} short/${sj.kind}${sj.format ? ` ${sj.format}` : ''} ${sj.short_id} (attempt ${sj.attempts})`)
        const beat = setInterval(() => { shortHeartbeat(sj.id).catch(() => undefined) }, 60_000)
        try {
          await asJob(async () => { if (sj.kind === 'render') await runShortRender(sj); else if (sj.kind === 'cover') await runShortCover(sj); else if (sj.kind === 'publish') await runShortPublish(sj); else await runShortExport(sj) })
          await finishShortJob(sj.id); console.log(`[video-worker] short/${sj.kind} done`)
        } catch (e) {
          if (e instanceof JobCancelled) { console.log(`[video-worker] short/${sj.kind} cancelled`); continue }
          const msg = e instanceof Error ? e.message : String(e)
          console.error(`[video-worker] short/${sj.kind} failed:`, msg)
          await logShortJob(sj.id, `Failed: ${msg}`).catch(() => undefined)
          console.log(`[video-worker] ${await failShortJob(sj, msg)}`)
        } finally { clearInterval(beat) }
        continue
      }
      const creative = ROLE === 'shorts' ? null : await claimNextCreativeJob()
      if (creative) {
        console.log(`[video-worker] creative/${creative.kind} session=${creative.agenda_session_id} speaker=${creative.speaker_id} (attempt ${creative.attempts})`)
        try {
          await asJob(async () => {
          if (creative.kind === 'lower_third') await runLowerThirdJob({ ...creative, params: creative.params as { variant_id: string } })
          else throw new Error(`Unknown creative job kind ${creative.kind}`)
          })
          await finishCreativeJob(creative.id); console.log(`[video-worker] creative/${creative.kind} done`)
        } catch (e) {
          const msg = e instanceof Error ? e.message : String(e)
          console.error(`[video-worker] creative/${creative.kind} failed:`, msg)
          console.log(`[video-worker] ${await failCreativeJob(creative, msg)}`)
        }
        continue
      }
      if (process.env.VIDEO_WORKER_ONCE) return
      await sleep(POLL_MS)
    } catch (e) { console.error('[video-worker] loop error:', e instanceof Error ? e.message : e); await sleep(POLL_MS) }
  }
}
main()
