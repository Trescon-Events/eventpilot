import { randomUUID } from 'node:crypto'
import { closeSync, createWriteStream, openSync, readFileSync, readSync, statSync } from 'node:fs'
import { basename } from 'node:path'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'

/* The one external AUDIO service in the first pass: Audo (audo.ai), its "Enhance voice" tool at full strength — noise, room echo and muffling
   removed, the voice left dry like a podcast. Chosen 3 Dec 2026 after A/B tests on DFS 2026 originals (full strength only: gentler settings kept
   the room noise; the editor rejected them). Pay as you go, 1 credit = 1 cent, enhance_voice = 5 credits a minute, charged only when a job succeeds.
   Flow (REST, one key): create file → upload (one PUT, or parts over 16 MB) → wait until checked → start the job → poll → download → delete.
   Nothing here touches the picture. The caller falls back to the built-in chain on any failure (audio-clean.ts). */

import { AUDO_CENTS_PER_CREDIT, audoCredits, partRanges } from './audio-cost'
export { AUDO_CENTS_PER_CREDIT, AUDO_CREDITS_PER_MIN, audoCredits, audoDollars, partRanges, resolveAudioMode, type AudioMode, type AudioReport } from './audio-cost'

const BASE = 'https://audo.ai'
export class AudoError extends Error { constructor(message: string, public code = 'audo_error', public retryable = false) { super(message) } }

export const audoConfigured = (): boolean => !!process.env.AUDO_API_KEY

const sleep = (ms: number) => new Promise(r => setTimeout(r, ms))
const absolute = (u: string) => (/^https?:/.test(u) ? u : `${BASE}${u}`)

async function call<T>(path: string, init: RequestInit = {}, tries = 3): Promise<T> {
  const key = process.env.AUDO_API_KEY; if (!key) throw new AudoError('AUDO_API_KEY is not set on this worker.', 'no_key')
  for (let i = 1; ; i++) {
    try {
      const r = await fetch(absolute(path), { ...init, headers: { Authorization: `Bearer ${key}`, ...(init.body && typeof init.body === 'string' ? { 'Content-Type': 'application/json' } : {}), ...(init.headers as Record<string, string> | undefined) }, signal: AbortSignal.timeout(120_000) })
      const text = await r.text(); let j: unknown = null; try { j = text ? JSON.parse(text) : null } catch { /* not JSON */ }
      if (r.ok) return j as T
      const e = (j as { error?: { code?: string; message?: string; retryable?: boolean } } | null)?.error
      const err = new AudoError(e?.message ?? `Audo answered ${r.status}`, e?.code ?? `http_${r.status}`, !!e?.retryable || r.status >= 500)
      if (err.retryable && i < tries) { await sleep(1500 * i); continue }
      throw err
    } catch (e) {
      if (e instanceof AudoError) throw e
      if (i < tries) { await sleep(1500 * i); continue }
      throw new AudoError(`Could not reach Audo: ${e instanceof Error ? e.message : String(e)}`, 'network', true)
    }
  }
}

type FileRec = { id: string; status: string; durationSeconds: number | null; error: unknown; prices: Record<string, number> | null }
type JobRec = { id: string; status: string; progress: number; stage?: string; outputFileIds: string[]; chargedCredits: number | null; quotedCredits: number | null; processedSeconds: number | null; error: unknown }

/** Credits available in the Audo account (so a session is never started that the balance cannot finish). */
export async function audoBalance(): Promise<number> { return (await call<{ availableCredits: number }>('/api/v1/account')).availableCredits }

async function put(url: string, body: Buffer, tries = 3): Promise<void> {
  for (let i = 1; ; i++) {
    try {
      const r = await fetch(url, { method: 'PUT', body: new Uint8Array(body), headers: { 'Content-Type': 'application/octet-stream' }, signal: AbortSignal.timeout(300_000) })
      if (r.ok) return
      if (i >= tries || r.status < 500) throw new AudoError(`Upload to Audo failed (${r.status}).`, 'upload', r.status >= 500)
    } catch (e) { if (e instanceof AudoError) throw e; if (i >= tries) throw new AudoError(`Upload to Audo failed: ${e instanceof Error ? e.message : String(e)}`, 'upload', true) }
    await sleep(2000 * i)
  }
}

/** Cleans `input` (an audio file; FLAC keeps it lossless) with Audo's Enhance voice and writes the result to `output`. Returns what it cost. */
export async function audoEnhanceFile(input: string, output: string, log: (line: string) => unknown, opts: { maxCredits?: number; timeoutMs?: number } = {}): Promise<{ credits: number; seconds: number; jobId: string }> {
  const size = statSync(input).size
  const created = await call<{ file: FileRec; upload: { url: string } | null; multipart: { partSizeBytes: number; partCount: number; partUrl: string; completeUrl: string } | null }>('/api/v1/files',
    { method: 'POST', body: JSON.stringify({ filename: basename(input), sizeBytes: size, contentType: /\.flac$/i.test(input) ? 'audio/flac' : 'audio/wav' }) })
  const fileId = created.file.id
  const cleanup = async (...ids: string[]) => { for (const id of ids) await call(`/api/v1/files/${id}`, { method: 'DELETE' }, 1).catch(() => undefined) }
  try {
    if (created.multipart) {
      const m = created.multipart, parts = partRanges(size, m.partSizeBytes), fd = openSync(input, 'r')
      try {
        for (let k = 0; k < parts.length; k += 3) {   // three parts at a time
          await Promise.all(parts.slice(k, k + 3).map(async p => {
            const buf = Buffer.alloc(p.end - p.start); readSync(fd, buf, 0, buf.length, p.start)
            await put(absolute(m.partUrl.replace('{n}', String(p.n))), buf)
          }))
          await log(`Studio audio: uploaded ${Math.min(parts.length, k + 3)} of ${parts.length} parts`)
        }
      } finally { closeSync(fd) }
      await call(m.completeUrl, { method: 'POST' })
    } else {
      if (!created.upload) throw new AudoError('Audo gave no upload link.', 'upload')
      await put(created.upload.url, readFileSync(input))
    }
    // the file is checked (length, format) before a job may start
    let rec: FileRec = created.file
    for (let i = 0; rec.status !== 'ready'; i++) {
      if (rec.status === 'failed' || rec.status === 'rejected' || i > 150) throw new AudoError(`Audo could not use the audio (${rec.status}).`, 'file_check')
      await sleep(2000); rec = await call<FileRec>(`/api/v1/files/${fileId}`)
    }
    const quote = rec.prices?.enhance_voice ?? audoCredits(rec.durationSeconds ?? 0)
    if (opts.maxCredits && quote > opts.maxCredits) throw new AudoError(`This would cost ${quote} credits, over the limit of ${opts.maxCredits}.`, 'over_limit')
    await log(`Studio audio: sent ${Math.round((rec.durationSeconds ?? 0) / 60)} minutes to Audo (${quote} credits, about $${(quote * AUDO_CENTS_PER_CREDIT / 100).toFixed(2)})`)
    const job = await call<JobRec>('/api/v1/jobs', { method: 'POST', body: JSON.stringify({ tool: 'enhance_voice', file_id: fileId, idempotency_key: randomUUID(), max_credits: quote }) })
    const deadline = Date.now() + (opts.timeoutMs ?? 90 * 60_000); let lastPct = -1, j = job
    while (j.status !== 'succeeded') {
      if (['failed', 'cancelled', 'canceled'].includes(j.status)) throw new AudoError(`Audo could not clean the audio: ${typeof j.error === 'string' ? j.error : JSON.stringify(j.error ?? j.status).slice(0, 200)}`, 'job_failed')
      if (Date.now() > deadline) throw new AudoError('Audo took too long.', 'timeout', true)
      await sleep(5000); j = await call<JobRec>(`/api/v1/jobs/${job.id}`)
      const pct = Math.floor((j.progress ?? 0) / 10) * 10; if (pct !== lastPct) { lastPct = pct; await log(`Studio audio: Audo is cleaning the sound (${j.progress ?? 0}%)`) }
    }
    const outId = j.outputFileIds[0]; if (!outId) throw new AudoError('Audo returned no file.', 'no_output')
    const dl = await call<{ url: string }>(`/api/v1/files/${outId}/download`)
    const res = await fetch(dl.url, { signal: AbortSignal.timeout(600_000) })
    if (!res.ok || !res.body) throw new AudoError(`Could not download the cleaned audio (${res.status}).`, 'download', true)
    await pipeline(Readable.fromWeb(res.body as Parameters<typeof Readable.fromWeb>[0]), createWriteStream(output))
    await cleanup(fileId, outId)   // Audo deletes files after 24 h anyway; we remove ours now
    return { credits: j.chargedCredits ?? quote, seconds: j.processedSeconds ?? rec.durationSeconds ?? 0, jobId: job.id }
  } catch (e) { await cleanup(fileId); throw e }
}
