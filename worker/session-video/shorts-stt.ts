import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { ffmpegProcess } from './ffmpeg-utils'
import type { Word } from '@/app/lib/session-videos/shorts-logic'
import { norm } from '@/app/lib/session-videos/shorts-logic'

/* Word-level timing for shorts (exact captions and cut points). OpenAI's hosted Whisper (whisper-1, $0.006 per audio minute) returns every
   word with its start and end. The audio is cut into ≤10-minute pieces at pauses and the pieces go up side by side, so an hour-long session
   takes about a minute. The words come back without punctuation; it is put back from the transcript text Whisper returns alongside. */

export const STT_MODEL = 'whisper-1'
const CHUNK_S = 600, PARALLEL = 4

/** Pauses in the audio, relative to this recording's own room noise (noise floor + 10 dB; DFS: floor −36 dB → −26 dB). */
export async function measurePauses(audio: string): Promise<Array<[number, number]>> {
  const st = await ffmpegProcess(['-hide_banner', '-nostats', '-i', audio, '-map', '0:a:0', '-af', 'astats=metadata=0', '-f', 'null', '-'], { keepStderr: 'all' })
  const floor = Number([...st.err.matchAll(/Noise floor dB: (-?[\d.]+)/g)].pop()?.[1] ?? -40)
  const thr = Math.min(-18, Math.max(-45, (Number.isFinite(floor) ? floor : -40) + 10))
  const r = await ffmpegProcess(['-hide_banner', '-nostats', '-i', audio, '-map', '0:a:0', '-af', `silencedetect=noise=${thr.toFixed(1)}dB:d=0.18`, '-f', 'null', '-'], { keepStderr: 'all' })
  const out: Array<[number, number]> = []; let s: number | null = null
  for (const line of r.err.split('\n')) {
    const a = line.match(/silence_start: (-?[\d.]+)/); if (a) s = Math.max(0, +a[1])
    const b = line.match(/silence_end: ([\d.]+)/); if (b && s !== null) { out.push([s, +b[1]]); s = null }
  }
  return out
}

/** Punctuation and capitals back onto Whisper's bare words, by walking the text's tokens alongside the words. */
export function punctuate(words: Array<{ word: string; start: number; end: number }>, text: string): Word[] {
  const toks = text.split(/\s+/).filter(Boolean)
  const out: Word[] = []; let j = 0
  for (const w of words) {
    const k = norm(w.word); let shown = w.word.trim()
    for (let look = j; look < Math.min(toks.length, j + 6); look++) { if (norm(toks[look]) === k) { shown = toks[look]; j = look + 1; break } }
    if (shown) out.push({ w: shown, a: +w.start.toFixed(3), b: +Math.max(w.end, w.start + 0.05).toFixed(3) })
  }
  return out
}

async function whisperChunk(file: string, hints: string): Promise<{ words: Array<{ word: string; start: number; end: number }>; text: string }> {
  const key = process.env.OPENAI_API_KEY; if (!key) throw new Error('OPENAI_API_KEY is not set on the worker (needed for short-clip captions).')
  for (let attempt = 1; ; attempt++) {
    const fd = new FormData()
    fd.append('file', new Blob([readFileSync(file)], { type: 'audio/mpeg' }), 'audio.mp3')
    fd.append('model', STT_MODEL); fd.append('response_format', 'verbose_json'); fd.append('timestamp_granularities[]', 'word'); fd.append('language', 'en')
    if (hints) fd.append('prompt', hints.slice(0, 800))
    const r = await fetch('https://api.openai.com/v1/audio/transcriptions', { method: 'POST', headers: { Authorization: `Bearer ${key}` }, body: fd })
    if (r.ok) { const j = await r.json() as { words?: Array<{ word: string; start: number; end: number }>; text?: string }; return { words: j.words ?? [], text: j.text ?? '' } }
    const body = (await r.text()).slice(0, 300)
    if (attempt >= 3 || (r.status < 500 && r.status !== 429)) throw new Error(`Speech-to-text failed (${r.status}): ${body}`)
    await new Promise(res => setTimeout(res, 3000 * attempt))
  }
}

/** All words of a local audio file, with session times. `pauses` (from measurePauses) choose the cut points between pieces. */
export async function transcribeWords(audio: string, durationS: number, pauses: Array<[number, number]>, hints: string, dir: string, log: (m: string) => unknown): Promise<Word[]> {
  // piece boundaries: the middle of the longest pause near every CHUNK_S mark
  const cuts = [0]
  for (let t = CHUNK_S; t < durationS - 60; t += CHUNK_S) {
    const p = pauses.filter(([x, y]) => y > t - 60 && x < t + 60).sort((u, v) => (v[1] - v[0]) - (u[1] - u[0]))[0]
    cuts.push(p ? (p[0] + p[1]) / 2 : t)
  }
  cuts.push(durationS)
  const pieces = cuts.slice(0, -1).map((a, i) => ({ a, b: cuts[i + 1], file: join(dir, `stt_${i}.mp3`) }))
  for (const p of pieces) await ffmpegProcess(['-y', '-v', 'error', '-ss', p.a.toFixed(3), '-t', (p.b - p.a).toFixed(3), '-i', audio, '-vn', '-ac', '1', '-ar', '16000', '-b:a', '48k', p.file])
  await log(`Timing every word (${pieces.length} piece${pieces.length === 1 ? '' : 's'} side by side)`)
  const results: Word[][] = new Array(pieces.length)
  let next = 0
  await Promise.all(Array.from({ length: Math.min(PARALLEL, pieces.length) }, async () => {
    for (let i = next++; i < pieces.length; i = next++) {
      const r = await whisperChunk(pieces[i].file, hints)
      results[i] = punctuate(r.words, r.text).map(w => ({ ...w, a: +(w.a + pieces[i].a).toFixed(3), b: +(w.b + pieces[i].a).toFixed(3) }))
    }
  }))
  return results.flat()
}

/** Loudness of the audio in 20 ms steps over [from, to] (session time, dB RMS). */
export async function levels(audio: string, from: number, to: number): Promise<Array<{ t: number; db: number }>> {
  if (to - from < 0.06) return []
  const r = await ffmpegProcess(['-hide_banner', '-nostats', '-ss', from.toFixed(3), '-t', (to - from).toFixed(3), '-i', audio, '-map', '0:a:0',
    '-af', 'aresample=48000,asetnsamples=n=960:p=0,astats=metadata=1:reset=1,ametadata=print:key=lavfi.astats.Overall.RMS_level', '-f', 'null', '-'], { keepStderr: 'all' })
  const out: Array<{ t: number; db: number }> = []; let t: number | null = null
  for (const line of r.err.split('\n')) {
    const p = line.match(/pts_time:([\d.]+)/); if (p) { t = +p[1]; continue }
    const m = line.match(/RMS_level=(-?[\d.]+|-inf)/)
    if (m && t !== null) { out.push({ t: from + t, db: m[1] === '-inf' ? -120 : +m[1] }); t = null }
  }
  return out
}
