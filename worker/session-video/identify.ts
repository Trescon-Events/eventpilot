import { spawn } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { GoogleGenerativeAI } from '@google/generative-ai'
import { GEMINI_FLASH_MODEL, GEMINI_PRO_MODEL } from '@/app/lib/ai/models'
import { supabaseAdmin } from '@/app/lib/supabase'
import { downloadToFile, clipKeyFor, uploadFile } from '@/app/lib/session-videos/storage'
import { logJob, type Job } from '@/app/lib/session-videos/jobs'
import { sessionSpeakers } from '@/app/lib/session-videos/speakers'
import { chooseSamples, voiceWindows, type ClipCheck, type ClipWindow } from '@/app/lib/session-videos/voice-clips'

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

/** Listens to and looks at one candidate window: how many different people speak, and what the shot is. Null if the check could not be made. */
export async function checkWindow(model: ReturnType<GoogleGenerativeAI['getGenerativeModel']>, proxy: string, dir: string, w: ClipWindow, tag: string, refs: Array<{ name: string; data: string; mime: string }> = []): Promise<ClipCheck | null> {
  // the model gets the clip itself (picture and sound together), so it can judge whose lips move with the voice it hears
  const len = w.end - w.start, clip = join(dir, `chk_${tag}.mp4`)
  await run('ffmpeg', ['-y', '-v', 'error', '-ss', String(w.start), '-t', String(len), '-i', proxy, '-vf', 'scale=480:-2,fps=12', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '30', '-c:a', 'aac', '-b:a', '64k', '-ac', '1', '-movflags', '+faststart', clip])
  const prompt = 'This is a short clip from a recorded conference session (picture and sound together). Reply ONLY JSON {"voices_heard": N, "speaker_on_screen": true|false, "shot": "close"|"medium"|"wide"|"none", "people_visible": N}.\n' +
    'voices_heard = how many DIFFERENT people you hear speaking in the clip (a question from one person and an answer from another is 2; a short remark or laugh from someone else also counts; one person talking the whole time is 1).\n' +
    'speaker_on_screen = true only if the person you hear speaking is clearly visible on screen and their mouth moves in time with the voice. False if the camera shows someone else (for example a listener), or a slide, the audience or nobody.\n' +
    'shot: "close" = one person fills the frame (head and shoulders or tighter); "medium" = one or two people framed from the waist up; "wide" = the stage or several people; "none" = slides, audience or graphics.\n' +
    'people_visible = how many people on stage are clearly visible.' +
    (refs.length ? '\nspeaker_name = the name, exactly as listed, of the person who is speaking on screen, chosen by comparing their face with the reference photos (' + refs.map(r => r.name).join('; ') + '); null if the speaker is not on screen or you are not sure. Add speaker_name to the JSON.' : '')
  const parts: Array<{ text: string } | { inlineData: { mimeType: string; data: string } }> = [{ text: prompt }]
  for (const r of refs) parts.push({ text: `Reference photo: ${r.name}` }, { inlineData: { mimeType: r.mime, data: r.data } })
  parts.push({ text: 'The clip:' }, { inlineData: { mimeType: 'video/mp4', data: (await readFile(clip)).toString('base64') } })
  const j = JSON.parse((await model.generateContent({ contents: [{ role: 'user', parts }] })).response.text()) as { voices_heard?: unknown; speaker_on_screen?: unknown; shot?: unknown; people_visible?: unknown; speaker_name?: unknown }
  const n = (v: unknown, d: number) => (typeof v === 'number' && isFinite(v) && v >= 0 ? Math.round(v) : d)
  const shot = (['close', 'medium', 'wide', 'none'] as const).find(x => x === j.shot) ?? 'none'
  const who = typeof j.speaker_name === 'string' ? refs.find(r => r.name.trim().toLowerCase() === (j.speaker_name as string).trim().toLowerCase())?.name ?? null : null
  return { voices_heard: Math.max(1, n(j.voices_heard, 2)), speaker_on_screen: j.speaker_on_screen === true, shot, people_visible: n(j.people_visible, 2), who }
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

    // A sample clip and frames per voice. The producer tells the voices apart by looking and listening, so each sample must be a stretch where ONLY
    // that voice speaks, the person on screen IS the one speaking, and two voices never show the same person. Candidate windows come from the
    // transcript (trimmed away from turn changes); each is checked by a quick model look-and-listen (with the speaker photos, when there are any),
    // then all voices choose together.
    const geminiKey0 = process.env.GEMINI_API_KEY, sessionId0 = v.agenda_session_id as string | null
    const checker = geminiKey0 ? new GoogleGenerativeAI(geminiKey0).getGenerativeModel({ model: GEMINI_FLASH_MODEL, generationConfig: { temperature: 0, responseMimeType: 'application/json' } }) : null
    let refPhotos: Photo[] = []
    if (checker && sessionId0) { try { const sps = await sessionSpeakers(v.event_id as string, sessionId0); refPhotos = await speakerPhotos(sps.map(s => s.id)) } catch { /* names are then simply not used */ } }
    const refs = refPhotos.map(p => ({ name: p.name, data: p.data, mime: p.mime }))
    // The transcript alone already says a lot (the moderator asks the questions and names the guests): a text-only guess of who each voice is, used
    // as the expected person for the clip choice. Judging whose lips move is the least reliable part, so this outranks what a picture check seems to show.
    const expected: Record<string, string | null> = {}
    if (checker && sessionId0) {
      try {
        const sps = await sessionSpeakers(v.event_id as string, sessionId0)
        if (sps.length) {
          const prior = await matchVoices({ apiKey: geminiKey0!, speakers: sps, photos: [], frameSets: Object.fromEntries(voiceIds.map(x => [x, [] as string[]])), segments })
          for (const sg of prior) if (sg.suggested_speaker_id && sg.confidence !== 'low') expected[sg.voice_id] = sps.find(x => x.id === sg.suggested_speaker_id)?.name ?? null
          await logJob(job.id, `From the transcript: ${Object.entries(expected).map(([k, n]) => `${k} is ${n}`).join(', ') || 'no voice could be matched to a person'}`)
        }
      } catch (e) { await logJob(job.id, `Transcript guess skipped: ${e instanceof Error ? e.message : String(e)}`) }
    }
    const perVoice: Record<string, Array<{ window: ClipWindow; check: ClipCheck | null }>> = {}
    const safeOf = (voiceId: string) => voiceId.replace(/\s+/g, '_').toLowerCase()
    for (const voiceId of voiceIds) {
      try {
        const wins = voiceWindows(segments, voiceId, { limit: 10 })
        if (!wins.length) { await logJob(job.id, `${voiceId}: no stretch of 5 s or more where only this voice speaks, skipping clip`); continue }
        perVoice[voiceId] = []
        if (!checker) { perVoice[voiceId].push({ window: wins[0], check: null }); continue }
        for (let k = 0; k < wins.length; k += 3) {   // three windows at a time
          const batch = wins.slice(k, k + 3)
          const res = await Promise.all(batch.map((w, j) => checkWindow(checker, proxyLocal, dir, w, `${safeOf(voiceId)}_${k + j}`, refs).catch(() => null)))
          batch.forEach((w, j) => perVoice[voiceId].push({ window: w, check: res[j] }))
        }
      } catch (e) { await logJob(job.id, `${voiceId}: checking the clips failed — ${e instanceof Error ? e.message : String(e)}`) }
    }
    const chosen = chooseSamples(perVoice, expected)
    for (const voiceId of voiceIds) {
      try {
        const best = chosen[voiceId]; if (!best) continue
        const w = best.pick.window, clipDur = w.end - w.start, c = best.pick.check, safe = safeOf(voiceId)
        await logJob(job.id, `${voiceId}: sample at ${fmt(w.start)} (${Math.round(clipDur)} s), ${c ? `${c.voices_heard} speaker${c.voices_heard === 1 ? '' : 's'} heard, ${c.shot} shot, ${c.speaker_on_screen ? `speaker on screen${best.who ? ` (${best.who})` : ''}` : 'speaker NOT on screen'}` : 'not checked'}${best.clean ? '' : ' — no clip with a single speaker was found'}`)
        const clipLocal = join(dir, `${safe}_clip.mp4`), frameLocal = join(dir, `${safe}_frame.jpg`)

        // Cut exactly (re-encoded: a stream copy starts at the keyframe BEFORE the chosen moment and would bring the other person's words in).
        await run('ffmpeg', ['-y', '-v', 'error', '-ss', String(w.start), '-t', String(clipDur), '-i', proxyLocal, '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '27', '-c:a', 'aac', '-b:a', '96k', '-movflags', '+faststart', clipLocal])
        // Frames at a quarter, half and three quarters of the clip: the frame the producer sees is the middle one; all three go to the matcher.
        await run('ffmpeg', ['-y', '-v', 'error', '-ss', String(w.start + clipDur / 2), '-i', proxyLocal, '-frames:v', '1', '-q:v', '2', frameLocal])
        const extra: string[] = []
        for (const f of [0.25, 0.75]) {
          const p = join(dir, `${safe}_frame_${f}.jpg`)
          try { await run('ffmpeg', ['-y', '-v', 'error', '-ss', String(w.start + clipDur * f), '-i', proxyLocal, '-frames:v', '1', '-q:v', '3', p]); extra.push(p) } catch { /* the middle frame is enough */ }
        }
        frameSets[voiceId] = [frameLocal, ...extra]

        const keys = clipKeyFor(v.event_id as string, job.session_video_id, voiceId)
        await uploadFile(keys.clip, clipLocal, 'video/mp4')
        await uploadFile(keys.frame, frameLocal, 'image/jpeg')
        clips[voiceId] = keys.clip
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
