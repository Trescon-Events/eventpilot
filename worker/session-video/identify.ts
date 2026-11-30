import { spawn } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { GoogleGenerativeAI } from '@google/generative-ai'
import { GEMINI_PRO_MODEL } from '@/app/lib/ai/models'
import { supabaseAdmin } from '@/app/lib/supabase'
import { downloadToFile, clipKeyFor, uploadFile } from '@/app/lib/session-videos/storage'
import { logJob, type Job } from '@/app/lib/session-videos/jobs'
import { sessionSpeakers } from '@/app/lib/session-videos/speakers'

/* Identify (Phase 2): after transcription, extract a short clip and a frame for each detected voice,
   upload them to R2, then optionally use Gemini Vision + speaker photos to pre-assign each voice to a speaker.
   This job NEVER throws — all per-voice errors are caught and logged. The video stays at 'transcribed'. */

type Segment = { start: number; end: number; voice_id: string; text: string }
type Suggestion = { voice_id: string; suggested_speaker_id: string | null; confidence: string; reason?: string }

function run(cmd: string, args: string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    const p = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'] })
    let out = '', err = ''
    p.stdout.on('data', d => { out += d }); p.stderr.on('data', d => { err = (err + d).slice(-4000) })
    p.on('error', e => reject(new Error(`${cmd} could not start: ${e.message}`)))
    p.on('close', code => (code === 0 ? resolve(out) : reject(new Error(`${cmd} exited ${code}: ${err.slice(-600)}`))))
  })
}

/** The longest consecutive run of a single voice in the transcript. Returns null if under minSecs. */
function longestCleanRun(segments: Segment[], voiceId: string, minSecs = 5): { start: number; end: number; duration: number } | null {
  let best: { start: number; end: number; duration: number } | null = null
  let runStart: number | null = null; let runEnd = 0
  for (const seg of segments) {
    if (seg.voice_id === voiceId) {
      if (runStart === null) runStart = seg.start
      runEnd = seg.end
    } else if (runStart !== null) {
      const dur = runEnd - runStart
      if (!best || dur > best.duration) best = { start: runStart, end: runEnd, duration: dur }
      runStart = null
    }
  }
  if (runStart !== null) { const dur = runEnd - runStart; if (!best || dur > best.duration) best = { start: runStart, end: runEnd, duration: dur } }
  return best && best.duration >= minSecs ? best : null
}

export async function runIdentify(job: Job): Promise<void> {
  const { data: v } = await supabaseAdmin.from('session_videos').select('id, event_id, proxy_path, agenda_session_id').eq('id', job.session_video_id).single()
  if (!v?.proxy_path) { await logJob(job.id, 'No proxy yet — skipping identify'); return }

  const { data: tr } = await supabaseAdmin.from('session_video_transcripts').select('segments, voices').eq('session_video_id', job.session_video_id).maybeSingle()
  if (!tr) { await logJob(job.id, 'No transcript yet — skipping identify'); return }

  const segments = (tr.segments ?? []) as Segment[]
  const voiceIds = ((tr.voices ?? []) as { voice_id: string }[]).map(x => x.voice_id)
  if (!voiceIds.length) { await logJob(job.id, 'No voices detected'); return }

  const dir = mkdtempSync(join(tmpdir(), 'svi-'))
  try {
    const proxyLocal = join(dir, 'proxy.mp4')
    await logJob(job.id, 'Downloading proxy for clip extraction')
    await downloadToFile(v.proxy_path as string, proxyLocal)

    const clips: Record<string, string> = {}
    const frameSets: Record<string, string[]> = {}

    // Extract clips and frames per voice
    for (const voiceId of voiceIds) {
      try {
        const run_ = longestCleanRun(segments, voiceId)
        if (!run_) { await logJob(job.id, `${voiceId}: no clean run ≥5s, skipping clip`); continue }
        const clipDur = Math.min(28, run_.duration)
        const safe = voiceId.replace(/\s+/g, '_').toLowerCase()
        const clipLocal = join(dir, `${safe}_clip.mp4`)
        const frameLocal = join(dir, `${safe}_frame.jpg`)

        // Extract clip (fast seek before -i, then re-encode to fix seek inaccuracies is not needed; -c copy is fine for samples)
        await run('ffmpeg', ['-y', '-v', 'error', '-ss', String(run_.start), '-t', String(clipDur), '-i', proxyLocal, '-c', 'copy', clipLocal])
        // Frames at a quarter, half and three quarters of the clip: the frame the producer sees is the middle one; all three go to the matcher
        // (on a wide stage shot one frame often shows the whole panel; several frames + the transcript narrow it down).
        const frameSec = run_.start + clipDur / 2
        await run('ffmpeg', ['-y', '-v', 'error', '-ss', String(frameSec), '-i', proxyLocal, '-frames:v', '1', '-q:v', '2', frameLocal])
        const extra: string[] = []
        for (const f of [0.25, 0.75]) {
          const p = join(dir, `${safe}_frame_${f}.jpg`)
          try { await run('ffmpeg', ['-y', '-v', 'error', '-ss', String(run_.start + clipDur * f), '-i', proxyLocal, '-frames:v', '1', '-q:v', '3', p]); extra.push(p) } catch { /* the middle frame is enough */ }
        }
        frameSets[voiceId] = [frameLocal, ...extra]

        const keys = clipKeyFor(v.event_id as string, job.session_video_id, voiceId)
        await uploadFile(keys.clip, clipLocal, 'video/mp4')
        await uploadFile(keys.frame, frameLocal, 'image/jpeg')
        clips[voiceId] = keys.clip
        await logJob(job.id, `${voiceId}: clip ${Math.round(clipDur)}s extracted and uploaded`)
      } catch (e) {
        await logJob(job.id, `${voiceId}: clip extraction failed — ${e instanceof Error ? e.message : String(e)}`)
      }
    }

    // Speaker suggestions (optional — skipped if no session, no GEMINI_API_KEY, no frames). Fixed 30 Nov 2026: this used to read a column that does not
    // exist (event_speakers.clean_photo_path), so the photo query failed silently and no video ever got a suggestion.
    let suggestions: Suggestion[] = []
    const geminiKey = process.env.GEMINI_API_KEY
    const sessionId = v.agenda_session_id as string | null
    if (!geminiKey || !sessionId) await logJob(job.id, `Speaker suggestions skipped: ${!sessionId ? 'no session linked yet' : 'no Gemini key'}`)
    else if (Object.keys(frameSets).length > 0) {
      try {
        const speakers = await sessionSpeakers(v.event_id as string, sessionId)
        if (!speakers.length) await logJob(job.id, 'Speaker suggestions skipped: the session has no speakers')
        else {
          const photos = await speakerPhotos(speakers.map(s => s.id))
          await logJob(job.id, `Matching ${Object.keys(frameSets).length} voice(s) against ${speakers.length} speaker(s) (${photos.length} with a photo) using the pictures and the transcript`)
          suggestions = await matchVoices({ apiKey: geminiKey, speakers, photos, frameSets, segments })
          for (const sg of suggestions) await logJob(job.id, `${sg.voice_id}: ${speakers.find(s => s.id === sg.suggested_speaker_id)?.name ?? 'not sure'} (${sg.confidence}${sg.reason ? ` — ${sg.reason}` : ''})`)
        }
      } catch (e) {
        await logJob(job.id, `Speaker suggestions failed: ${e instanceof Error ? e.message : String(e)}`)
      }
    }

    // Also enqueue identify again after a short while if voice_clips were generated (so presigned URLs in Detail are fresh)
    // — no, just save the R2 keys; presigning happens on-demand in videoDetail

    await supabaseAdmin.from('session_video_transcripts')
      .update({ voice_clips: clips, voice_suggestions: suggestions })
      .eq('session_video_id', job.session_video_id)

    await logJob(job.id, `Identify done: ${Object.keys(clips).length} clip(s), ${suggestions.filter(s => s.suggested_speaker_id).length} suggestion(s)`)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

type Speaker = { id: string; name: string; title?: string | null; company?: string | null; moderator?: boolean }
type Photo = { id: string; name: string; data: string; mime: string }

/** Each speaker's best photo (processed → original → raw upload), as base64 for the model. Missing photos are simply left out. */
export async function speakerPhotos(ids: string[]): Promise<Photo[]> {
  const { data, error } = await supabaseAdmin.from('event_speakers').select('id, name, public_name, photo_processed_url, photo_original_url, photo_url').in('id', ids)
  if (error) throw new Error(`Could not read the speaker photos: ${error.message}`)
  const out: Photo[] = []
  for (const r of data ?? []) {
    for (const url of [r.photo_processed_url, r.photo_original_url, r.photo_url] as Array<string | null>) {
      if (!url) continue
      try {
        const res = await fetch(url); if (!res.ok) continue
        const mime = (res.headers.get('content-type') ?? 'image/jpeg').split(';')[0].trim()
        if (!/^image\/(jpeg|png|webp)$/.test(mime)) continue
        const buf = Buffer.from(await res.arrayBuffer()); if (buf.length < 1000) continue
        out.push({ id: r.id as string, name: ((r.public_name || r.name) as string), data: buf.toString('base64'), mime }); break
      } catch { /* try the next copy */ }
    }
  }
  return out
}

const fmt = (t: number) => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}`

/** One call for all voices: reference photos, frames taken while each voice speaks, and the transcript (moderators name the people they
    turn to, people introduce themselves). Returns a suggestion per voice; a speaker is never suggested for two voices. */
export async function matchVoices(a: { apiKey: string; speakers: Speaker[]; photos: Photo[]; frameSets: Record<string, string[]>; segments: Segment[] }): Promise<Suggestion[]> {
  type Part = { text: string } | { inlineData: { mimeType: string; data: string } }
  const voices = Object.keys(a.frameSets)
  let transcript = a.segments.map(s => `[${fmt(s.start)}] ${s.voice_id}: ${s.text}`).join('\n')
  if (transcript.length > 120_000) transcript = transcript.slice(0, 120_000) + '\n[… transcript cut]'
  const parts: Part[] = [{ text: `You are matching the voices in a recorded conference session to the session's speakers.\n\nSPEAKERS (from our records):\n${a.speakers.map(s => `- ${s.name}${s.title || s.company ? ` — ${[s.title, s.company].filter(Boolean).join(', ')}` : ''}${s.moderator ? ' (MODERATOR)' : ''}`).join('\n')}\n\nREFERENCE PHOTOS:` }]
  for (const p of a.photos) parts.push({ text: `\n${p.name}:` }, { inlineData: { mimeType: p.mime, data: p.data } })
  parts.push({ text: '\n\nFRAMES taken from the video while each voice was talking (the person talking is usually the one with the microphone or mouth open; a wide shot can show several people):' })
  for (const v of voices) {
    parts.push({ text: `\n${v}:` })
    for (const f of a.frameSets[v]) parts.push({ inlineData: { mimeType: 'image/jpeg', data: (await readFile(f)).toString('base64') } })
  }
  parts.push({ text: `\n\nTRANSCRIPT (voice labels are automatic):\n${transcript}\n\nFor each voice (${voices.join(', ')}) decide which speaker it is. Use every clue: the moderator asks the questions and introduces people by name; people are addressed by name before they answer ("Jason, …"); self-introductions; job titles and companies mentioned; the photos against the frames. Each speaker can be at most one voice. If a voice is not one of the listed speakers (e.g. an announcer or audience member) or you are unsure, answer "unknown".\n\nConfidence: "high" = clear evidence (named in the transcript AND/OR an unmistakable face match); "medium" = good but indirect evidence; "low" = a guess.\n\nReply ONLY with JSON: {"voices":[{"voice":"Voice A","speaker":"<exact name from the list or unknown>","confidence":"high|medium|low","reason":"<max 15 words>"}]}` })
  const model = new GoogleGenerativeAI(a.apiKey).getGenerativeModel({ model: GEMINI_PRO_MODEL, generationConfig: { temperature: 0.1, responseMimeType: 'application/json', maxOutputTokens: 4096 } })
  const r = await model.generateContent({ contents: [{ role: 'user', parts }] })
  const parsed = JSON.parse(r.response.text()) as { voices?: Array<{ voice?: string; speaker?: string; confidence?: string; reason?: string }> }
  return pickSuggestions(voices, a.speakers, parsed.voices ?? [])
}

/** Model answer → suggestions: exact-name match only, confidence normalised, and if two voices claim one speaker only the more confident keeps it. */
export function pickSuggestions(voices: string[], speakers: Array<{ id: string; name: string }>, answer: Array<{ voice?: string; speaker?: string; confidence?: string; reason?: string }>): Suggestion[] {
  const rank: Record<string, number> = { high: 3, medium: 2, low: 1 }
  const out: Suggestion[] = voices.map(voice => {
    const a = answer.find(x => (x.voice ?? '').trim().toLowerCase() === voice.toLowerCase())
    const sp = a?.speaker ? speakers.find(s => s.name.trim().toLowerCase() === a.speaker!.trim().toLowerCase()) : undefined
    const confidence = sp && a?.confidence && rank[a.confidence] ? a.confidence : 'low'
    return { voice_id: voice, suggested_speaker_id: sp?.id ?? null, confidence: sp ? confidence : 'low', reason: a?.reason?.slice(0, 120) }
  })
  const lose = out.filter(s => s.suggested_speaker_id && out.some(o => o !== s && o.suggested_speaker_id === s.suggested_speaker_id && rank[o.confidence] >= rank[s.confidence]))
  for (const s of lose) { s.suggested_speaker_id = null; s.confidence = 'low' }
  return out
}
