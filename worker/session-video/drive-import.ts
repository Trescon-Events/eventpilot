import { supabaseAdmin } from '@/app/lib/supabase'
import { completeMultipart, listParts, objectSize, presignPart, startMultipart, keysFor, UPLOAD_PART_SIZE } from '@/app/lib/session-videos/storage'
import { enqueueJob, logJob, MAX_ATTEMPTS, type Job } from '@/app/lib/session-videos/jobs'

/* Drive import job: streams the chosen Google Drive file into R2 in 64 MB range chunks, then hands off to the ingest job.
   The access token is stored temporarily in drive_access_token and cleared once the import finishes.
   Google OAuth access tokens expire in ~1 hour; files larger than ~4 GB should be expected to complete within that window. */

const CHUNK = UPLOAD_PART_SIZE   // 64 MiB — matches R2 multipart and browser upload part size
const CONCURRENCY = 3            // fetch+upload this many chunks in parallel

export async function runDriveImport(job: Job): Promise<void> {
  const { data: v, error: ve } = await supabaseAdmin.from('session_videos')
    .select('id, event_id, source_ref, drive_file_id, drive_access_token, size_bytes, content_type, original_path, upload_id')
    .eq('id', job.session_video_id).single()
  if (ve || !v) throw new Error(`Video record not found: ${ve?.message ?? 'no data'}`)

  const fileId = v.drive_file_id as string | null
  const token = v.drive_access_token as string | null
  // A pasted share link (createVideoFromDriveLink) has no sign-in token: the file is shared "Anyone with the link", so the Drive API key reads it.
  const apiKey = process.env.NEXT_PUBLIC_GOOGLE_DRIVE_API_KEY
  if (!fileId || (!token && !apiKey)) throw new Error('drive_file_id or drive_access_token missing from the video record.')

  const sizeBytes = v.size_bytes as number
  const contentType = (v.content_type as string | null) ?? 'video/mp4'
  let originalPath = v.original_path as string | null
  let uploadId = v.upload_id as string | null

  const finish = async () => {
    await supabaseAdmin.from('session_videos').update({
      status: 'uploaded', upload_id: null, drive_access_token: null, bytes_transferred: sizeBytes, error: null, updated_at: new Date().toISOString(),
    }).eq('id', job.session_video_id)
    await enqueueJob(job.session_video_id, 'ingest')
  }

  // If the record was somehow left without a multipart in progress, restart it
  if (!originalPath || !uploadId) {
    const name = (v.source_ref as string | null) ?? 'video.mp4'
    originalPath = keysFor(v.event_id as string, job.session_video_id, name).original
    uploadId = await startMultipart(originalPath, contentType)
    await supabaseAdmin.from('session_videos').update({ original_path: originalPath, upload_id: uploadId }).eq('id', job.session_video_id)
  }

  // Resume: find which parts are already in R2. If the multipart upload is gone, the previous run may have finished it just before it stopped:
  // a complete file of the right size means only the bookkeeping is left; otherwise start a fresh multipart upload.
  let existing: Array<{ PartNumber: number; ETag: string; Size: number }>
  try { existing = await listParts(originalPath, uploadId) }
  catch (e) {
    if ((await objectSize(originalPath)) === sizeBytes) { await logJob(job.id, 'The file was already complete in storage — continuing'); await finish(); return }
    await logJob(job.id, `Starting the transfer again (${e instanceof Error ? e.message : String(e)})`)
    uploadId = await startMultipart(originalPath, contentType)
    await supabaseAdmin.from('session_videos').update({ upload_id: uploadId, bytes_transferred: 0 }).eq('id', job.session_video_id)
    existing = []
  }
  const done = new Map(existing.map(p => [p.PartNumber, p.ETag]))
  const totalParts = Math.ceil(sizeBytes / CHUNK)

  await logJob(job.id, `Importing ${totalParts} part(s) from Google Drive (${done.size} already done, concurrency ${CONCURRENCY})`)

  const queue = Array.from({ length: totalParts }, (_, i) => i + 1).filter(n => !done.has(n))
  let qi = 0
  let transferred = done.size * CHUNK
  let stop = false   // one part failed for good: the other lanes take no new parts

  // The producer's Google sign-in token lasts about an hour. When it has expired (401) and the file is shared "Anyone with the link", the API key
  // still reads it; otherwise the import cannot go on and the producer picks the file again.
  let useToken = !!token
  const driveUrl = () => `https://www.googleapis.com/drive/v3/files/${fileId}?alt=media${useToken ? '' : `&key=${apiKey}`}`

  async function fetchAndUpload(n: number): Promise<void> {
    const start = (n - 1) * CHUNK
    const end = Math.min(sizeBytes - 1, n * CHUNK - 1)
    for (let attempt = 1; ; attempt++) {
      try {
        const driveRes = await fetch(driveUrl(), { headers: { ...(useToken ? { Authorization: `Bearer ${token}` } : {}), Range: `bytes=${start}-${end}` } })
        if (driveRes.status === 401 && useToken) {
          if (apiKey) { useToken = false; await logJob(job.id, 'The Google sign-in expired — continuing with the share link access'); continue }
          throw Object.assign(new Error('The Google Drive sign-in for this import has expired. Remove the video and pick the file from Drive again.'), { final: true })
        }
        if (!driveRes.ok) {
          const body = await driveRes.text().catch(() => '')
          const final = driveRes.status === 403 || driveRes.status === 404 || driveRes.status === 401
          throw Object.assign(new Error(driveRes.status === 403 || driveRes.status === 401
            ? `Google Drive refused access (${driveRes.status}). Share the file with "Anyone with the link", or pick it from Drive again. ${body.slice(0, 120)}`
            : `Drive API returned ${driveRes.status} for bytes ${start}-${end}: ${body.slice(0, 200)}`), { final })
        }
        const chunk = await driveRes.arrayBuffer()
        if (chunk.byteLength !== end - start + 1) throw new Error(`Drive sent ${chunk.byteLength} bytes for part ${n}, expected ${end - start + 1}.`)
        const url = await presignPart(originalPath!, uploadId!, n)
        const r2Res = await fetch(url, { method: 'PUT', body: chunk })
        if (!r2Res.ok) throw new Error(`R2 upload failed for part ${n}/${totalParts} (${r2Res.status}).`)
        break
      } catch (e) {
        if ((e as { final?: boolean }).final || attempt >= 4 || stop) throw e
        await new Promise(r => setTimeout(r, 3000 * attempt * attempt))   // network blip, Drive 429/5xx: try this part again
      }
    }
    transferred += (end - start + 1)
    await supabaseAdmin.from('session_videos').update({ bytes_transferred: Math.min(sizeBytes, transferred) }).eq('id', job.session_video_id)
    await logJob(job.id, `Part ${n}/${totalParts} done (${Math.round(Math.min(sizeBytes, transferred) / sizeBytes * 100)}%)`)
  }

  try {
    const lanes = await Promise.allSettled(Array.from({ length: CONCURRENCY }, async () => {
      while (qi < queue.length && !stop) {
        const n = queue[qi++]
        try { await fetchAndUpload(n) } catch (e) { stop = true; throw e }
      }
    }))
    const failed = lanes.find((l): l is PromiseRejectedResult => l.status === 'rejected')
    if (failed) throw failed.reason
    // The part list is read back from storage (an ETag header lost on the way cannot lose the file).
    await completeMultipart(originalPath, uploadId, await listParts(originalPath, uploadId))
  } catch (e) {
    // A Google token must not stay in the table once it can no longer be used (final failure, or refused).
    if (job.attempts >= MAX_ATTEMPTS || (e as { final?: boolean }).final) await supabaseAdmin.from('session_videos').update({ drive_access_token: null }).eq('id', job.session_video_id)
    throw e
  }
  await finish()
}
