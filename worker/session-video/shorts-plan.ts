import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { GoogleGenerativeAI } from '@google/generative-ai'
import { GEMINI_PRO_MODEL } from '@/app/lib/ai/models'
import { supabaseAdmin } from '@/app/lib/supabase'
import { deletePrefix, downloadToFile, uploadFile, videoPrefix } from '@/app/lib/session-videos/storage'
import { assertNotCancelled, logJob, type Job } from '@/app/lib/session-videos/jobs'
import { enqueueShortJob } from '@/app/lib/session-videos/short-jobs'
import { sessionSpeakers } from '@/app/lib/session-videos/speakers'
import { writeShortsText } from '@/app/lib/session-videos/shorts-text'
import {
  cutAfter, cutBefore, findQuote, speechEnd, fixCaps, fmtClock, mergeShortsConfig, screenTags, segOfWords, sentences, trimToPauses, turnEnds,
  type CapLine, type NameTag, type Range, type Seg, type ShortPlan, type Word,
} from '@/app/lib/session-videos/shorts-logic'
import { ffmpegProcess, probe } from './ffmpeg-utils'
import { levels, measurePauses, STT_MODEL, transcribeWords } from './shorts-stt'
import { fr, layoutRange, type Box, type LayoutCtx } from './shorts-layout'
import { speakerPhotos } from './identify'

/* shorts_plan job: finds the best moments in a session and plans each short (nothing is rendered here — each short then renders as its own
   job, on any worker replica). Steps: word timing (once per video) → the editor's picks (Gemini Pro) → the teaser chosen by ear (Gemini listens
   to the candidates) → the 9:16 layout (faces) → one session_video_shorts row per short + a render job each. Re-running replaces the shorts. */

const TRANS = 0.72
type Pick = { parts: Array<[number, number]>; hook: string; keyword: string; teasers: string[]; speaker: string; summary: string; why: string; score: number }

export async function runShortsPlan(job: Job): Promise<void> {
  // every progress line also checks for a cancel (Cancel on the Shorts page): the job stops at its next step
  const log = async (m: string) => { await logJob(job.id, m); await assertNotCancelled(job.id) }
  const { data: v } = await supabaseAdmin.from('session_videos').select('*').eq('id', job.session_video_id).single()
  if (!v) throw new Error('Video not found.')
  const prep = (v.enhance_prep ?? {}) as { clean_path?: string | null; audio_path?: string | null; session_path?: string | null }
  if (!prep.clean_path && !(prep.session_path && prep.audio_path)) throw new Error('The cleaned video is not ready yet — shorts are cut from it. Try again once "Download cleaned video" is available.')
  if (!v.agenda_session_id) throw new Error('Link the video to its agenda session first.')
  const { data: tr } = await supabaseAdmin.from('session_video_transcripts').select('segments, voices, words').eq('session_video_id', v.id).maybeSingle()
  if (!tr?.segments) throw new Error('The video has no transcript yet.')
  await supabaseAdmin.from('session_videos').update({ shorts_status: 'planning', shorts_error: null, updated_at: new Date().toISOString() }).eq('id', v.id)

  const eventId = v.event_id as string
  const [{ data: ev }, { data: ses }, { data: st }, speakers] = await Promise.all([
    supabaseAdmin.from('events').select('name').eq('id', eventId).single(),
    supabaseAdmin.from('event_agenda_sessions').select('title').eq('id', v.agenda_session_id).single(),
    supabaseAdmin.from('event_thumbnail_settings').select('shorts_config').eq('event_id', eventId).maybeSingle(),
    sessionSpeakers(eventId, v.agenda_session_id as string),
  ])
  const cfg = mergeShortsConfig(st?.shorts_config)
  const segs = tr.segments as Seg[]
  const voiceTo = new Map(((tr.voices ?? []) as Array<{ voice_id: string; speaker_id: string | null }>).map(x => [x.voice_id, speakers.find(s => s.id === x.speaker_id)]))
  const who = (voice: string) => voiceTo.get(voice)?.name ?? voice
  const MOD = new Set(speakers.filter(s => s.moderator).map(s => s.name))

  const dir = mkdtempSync(join(tmpdir(), 'shorts-'))
  try {
    // ── 1. audio, pauses and word timing ──
    const audioKey = prep.audio_path ?? (v.audio_path as string | null)
    if (!audioKey) throw new Error('The video has no audio copy yet.')
    const audio = join(dir, 'audio.m4a'); await downloadToFile(audioKey, audio)
    const durationS = (v.duration_s as number | null) ?? (await probe(audio)).duration
    await log('Measuring pauses')
    const pauses = await measurePauses(audio)
    let raw = (tr.words as Word[] | null) ?? null
    if (!raw?.length) {
      const hints = [ev?.name, ...speakers.map(s => [s.name, s.company].filter(Boolean).join(', '))].filter(Boolean).join('; ')
      raw = await transcribeWords(audio, durationS, pauses, hints, dir, log)
      await supabaseAdmin.from('session_video_transcripts').update({ words: raw, words_model: STT_MODEL }).eq('session_video_id', v.id)
      await log(`${raw.length} words timed`)
    }
    const words = trimToPauses(fixCaps(raw), pauses)
    const segOf = segOfWords(words, turnEnds(segs, words, pauses))
    const speakerAt = (i: number) => who(segs[segOf[Math.max(0, Math.min(words.length - 1, i))]]?.voice_id ?? '')
    const sents = sentences(words, speakerAt)
    /** The cut after word i, from the sound: where the speaking actually stops (timings end words early, which clipped e.g. "cybersecurity"),
        but never far into the next word; the timing-based cut when the speech runs straight on. */
    const endAt = async (i: number): Promise<number> => {
      const w = words[i], nx = words[i + 1], base = cutAfter(words, i)
      if (!nx) return base
      const limit = Math.max(nx.a + 0.4, w.b + 0.35)
      const lv = await levels(audio, w.a, limit + 0.1).catch(() => [])
      const e = speechEnd(lv, w.a, w.b)
      return e !== null && e <= limit + 0.05 ? Math.max(base, e) : base
    }

    // ── 2. the editor's picks ──
    await log('Choosing the best moments')
    const transcript = sents.map((s, i) => `#${i} [${fmtClock(s.a)}, ${Math.round(s.b - s.a)} s] ${s.voice}${MOD.has(s.voice) ? ' (moderator)' : ''}: ${s.text}${!sents[i + 1] || sents[i + 1].voice !== s.voice ? '   ⟂END OF TURN' : ''}`).join('\n')
    const prompt = `You are the senior social video editor for "${ev?.name ?? 'the event'}". From this session, pick the ${cfg.clip_count} best moments to publish as shorts on YouTube Shorts, Instagram Reels and LinkedIn.

SESSION: ${ses?.title ?? ''}
SPEAKERS: ${speakers.map(s => `${s.name} — ${[s.title, s.company].filter(Boolean).join(', ')}${s.moderator ? ' (moderator)' : ''}`).join('; ')}

Each short = TEASER (a line from inside the clip, played first) → rewind → the CLIP.

HOW TO CUT A CLIP — it must feel like a complete, polished moment, never chopped:
- START: normally with the moderator's question that leads into the answer, from the start of the actual question (skip greetings or "thank you" lines before it), so the viewer knows what is being answered. If the answer is very long and you use just one point from it, start where that point begins.
- END: only when the speaker has fully finished the point — the example, the number, the conclusion all included. Best is the end of the answer (⟂END OF TURN). Never end while the speaker is still building the same thought. End on the speaker's own words — not on the moderator's reaction, thanks, or next question.
- SHORTER WHERE POSSIBLE, NEVER CUT OFF: a clip may be made of 2–4 PARTS of the session joined together, leaving out a tangent, a repetition or a long preamble in between — only where the joins are invisible to the meaning (each part ends at the end of a sentence and the next part starts at the start of one, and the story still flows). Never leave out the end of a point.
- LENGTH: as long as the complete moment needs, at most ${cfg.max_seconds} s in total (platform limit). Completeness beats brevity.
- ONE idea a viewer understands with no context; no "as he said earlier". Clips must not overlap each other.

WHAT IS WORTH CLIPPING — viewer interest first: a strong opinion, a surprising fact or number, a clear explanation of something people want to understand, a prediction, a vivid story, a quotable line.

EDITORIAL GUIDANCE from the organisers (follow it, but don't be more cautious than it asks):
${cfg.guidance}

THE TEASER decides in 3–8 seconds whether someone keeps watching. Give 3 DIFFERENT candidates, each copied WORD FOR WORD from inside the clip:
- a WHOLE sentence, copied from its first word (keep a leading "So" or "And" — the teaser must not start mid-sentence) to its natural stop; 8–28 words;
- it must stand completely on its own: a stranger understands it with no context. Never a line that leans on what came before ("So they're looking for…", "That's why…", "this", "they" or "it" pointing at something not in the line);
- at least one candidate states the clip's central claim or most striking point outright (the line that best sums up why the clip matters);
- it should make the viewer think "wait — why?" or "really?": a bold or contrarian claim, a surprising number, a vivid phrase, a prediction, or a provocative question from the moderator; not the clip's opening sentence.

TRANSCRIPT (sentence number, start time, length, speaker; ⟂END OF TURN marks where a speaker stops):
${transcript}

For each clip give: parts = list of [first, last] sentence numbers (inclusive, in order; one part if no tangent is left out), a hook title (max 55 characters, punchy, factual, no clickbait, no emojis, no hashtags), ONE keyword from the hook title to highlight, a 1–2 sentence summary for the post description, the 3 teaser candidates (exact words), the main speaker's exact name, a one-line reason, and a score 1–10.
Reply ONLY with JSON: {"clips":[{"parts":[[12,19]],"hook":"...","keyword":"...","summary":"...","teasers":["...","...","..."],"speaker":"...","why":"...","score":8}]}`
    const pro = new GoogleGenerativeAI(process.env.GEMINI_API_KEY!).getGenerativeModel({ model: GEMINI_PRO_MODEL, generationConfig: { temperature: 0.3, responseMimeType: 'application/json', maxOutputTokens: 32768 } })
    let picks: Pick[] = []
    for (let attempt = 0; attempt < 2 && !picks.length; attempt++) {
      try { picks = (JSON.parse((await pro.generateContent(prompt)).response.text()) as { clips: Pick[] }).clips } catch (e) { await log(`Picking retry: ${(e as Error).message.slice(0, 120)}`) }
    }
    picks = picks.map(p => ({ ...p, parts: (p.parts ?? []).map(([a, b]) => [Math.max(0, Math.min(a, b)), Math.min(sents.length - 1, Math.max(a, b))] as [number, number]).filter(([a, b]) => sents[a] && sents[b]).sort((x, y) => x[0] - y[0]) }))
      .filter(p => p.parts.length).sort((a, b) => b.score - a.score)
    if (!picks.length) throw new Error('The editor model returned no usable clips.')

    // ── 3. teaser by ear ──
    await log('Listening to the teaser options')
    const judge = new GoogleGenerativeAI(process.env.GEMINI_API_KEY!).getGenerativeModel({ model: GEMINI_PRO_MODEL, generationConfig: { temperature: 0.2, responseMimeType: 'application/json', maxOutputTokens: 8192 } })
    const teaserIdx: Array<[number, number] | null> = []
    for (const [ci, p] of picks.entries()) {
      const from = sents[p.parts[0][0]].i0, to = sents[p.parts[p.parts.length - 1][1]].i1
      // a teaser always starts at the start of its sentence and ends at its end (when the model's quote is a few words short of either)
      const whole = (q: [number, number] | null): [number, number] | null => {
        if (!q) return null
        const s0 = sents.find(s => s.i0 <= q[0] && q[0] <= s.i1), s1 = sents.find(s => s.i0 <= q[1] && q[1] <= s.i1)
        return [s0 && q[0] - s0.i0 <= 5 ? Math.max(from, s0.i0) : q[0], s1 && s1.i1 - q[1] <= 5 ? Math.min(to, s1.i1) : q[1]]
      }
      const found = (p.teasers ?? []).map(t => ({ t, q: whole(findQuote(words, t, from, to)) })).filter(x => x.q) as Array<{ t: string; q: [number, number] }>
      if (!found.length) { teaserIdx.push(null); continue }
      let best = 0
      if (found.length > 1) {
        const parts: Array<{ text: string } | { inlineData: { data: string; mimeType: string } }> = [{ text: `Candidate opening hooks for a short video titled "${p.hook}" (${p.why}). The clip: ${p.summary ?? ''} The hook is the first thing a scroller hears. Listen to each.` }]
        for (const [k, x] of found.entries()) {
          const f = join(dir, `t_${ci}_${k}.mp3`), a = cutBefore(words, x.q[0], pauses), b = await endAt(x.q[1])
          await ffmpegProcess(['-y', '-v', 'error', '-ss', a.toFixed(3), '-t', (b - a).toFixed(3), '-i', audio, '-vn', '-ac', '1', '-b:a', '96k', f])
          parts.push({ text: `Candidate ${k} (${(b - a).toFixed(1)} s): "${words.slice(x.q[0], x.q[1] + 1).map(w => w.w).join(' ')}"` }); parts.push({ inlineData: { data: readFileSync(f).toString('base64'), mimeType: 'audio/mp3' } })
        }
        parts.push({ text: `Pick the ONE that would best make someone stop scrolling and keep watching. In this order: (1) it makes complete sense to a stranger with no context: a line that leans on what came before ("so they're looking for…", "that's why…", "they"/"this" pointing at something not in the line) is out; (2) it carries the clip's central point or its most striking claim, not a side detail; (3) a clean start and finish (the whole sentence heard from its first word, no cut-off word, no stumble, no "um"); (4) said with energy and conviction. Reply ONLY JSON {"best":0,"why":"..."}` })
        try { best = Math.max(0, Math.min(found.length - 1, (JSON.parse((await judge.generateContent(parts)).response.text()) as { best: number }).best)) } catch { best = 0 }
      }
      teaserIdx.push(found[best].q)
    }

    // ── 4. layout + rows ──
    if (!prep.clean_path) {
      // Videos prepared before 30 Nov 2026 have the cleaned picture and sound as separate files: join them once (no re-encode), as enhance-prep now does.
      await log('Joining the cleaned picture and sound (once)')
      const pic = join(dir, 'prep_session.mp4'), snd = join(dir, 'prep_audio.m4a'), clean = join(dir, 'clean.mp4')
      await Promise.all([downloadToFile(prep.session_path!, pic), downloadToFile(prep.audio_path!, snd)])
      await ffmpegProcess(['-y', '-v', 'error', '-i', pic, '-i', snd, '-map', '0:v:0', '-map', '1:a:0', '-c', 'copy', '-shortest', '-movflags', '+faststart', clean])
      const cleanKey = `${videoPrefix(eventId, v.id as string)}clean.mp4`
      await uploadFile(cleanKey, clean, 'video/mp4')
      prep.clean_path = cleanKey
      await supabaseAdmin.from('session_videos').update({ enhance_prep: { ...(v.enhance_prep as object), clean_path: cleanKey } }).eq('id', v.id)
      rmSync(pic, { force: true }); rmSync(snd, { force: true })
    }
    // The layout reads many single frames: from a local copy that is quick (a 1–2 GB download takes seconds on the worker's network).
    const local = join(dir, 'clean.mp4')
    if (!existsSync(local)) { await log('Fetching the cleaned video'); await downloadToFile(prep.clean_path, local) }
    const photos = (await speakerPhotos(speakers.map(s => s.id))).map(p => ({ name: p.name, data: p.data, mime: p.mime }))
    const ctx: LayoutCtx = { src: local, words, speakerAt, photos, cfg, scratch: dir, faces: new Map<string, Box[]>(), log }
    const prefix = `${videoPrefix(eventId, v.id as string)}shorts/`
    // last chance to cancel with the current shorts untouched; from here they are replaced. A review round that is out is withdrawn (its clips go).
    await assertNotCancelled(job.id)
    await supabaseAdmin.from('short_approval_rounds').update({ status: 'withdrawn' }).eq('session_video_id', v.id).eq('status', 'pending')
    await deletePrefix(prefix).catch(() => 0)
    await supabaseAdmin.from('session_video_shorts').delete().eq('session_video_id', v.id)

    // Clips are planned three at a time; each is saved (and starts rendering on any free worker) as soon as it is planned.
    let made = 0, next = 0
    const planOne = async (ci: number, p: Pick) => {
      const q = teaserIdx[ci]; if (!q) { await log(`Clip "${p.hook}": teaser not found in the clip — skipped`); return }
      await log(`Planning: ${p.hook}`)
      // main = the parts; joins closer than a second are merged
      const spans: Array<[number, number]> = []
      for (const [f, l] of p.parts) {
        const a = fr(cutBefore(words, sents[f].i0, pauses)), b = fr(await endAt(sents[l].i1))
        if (spans.length && a - spans[spans.length - 1][1] < 1) spans[spans.length - 1][1] = b; else spans.push([a, b])
      }
      const ranges: Range[] = []
      for (const [a, b] of spans) ranges.push({ a, b, pieces: await layoutRange(ctx, a, b) })
      const ta = fr(cutBefore(words, q[0], pauses)), tb = fr(await endAt(q[1])), td = fr(tb - ta)
      const teaser: Range = { a: ta, b: tb, pieces: await layoutRange(ctx, ta, tb) }
      const offs: number[] = []; let mainDur = 0
      for (const r of ranges) { offs.push(mainDur); mainDur += fr(r.b - r.a) }
      const total = td + TRANS + mainDur
      const toShort = (ri: number, t: number) => td + TRANS + offs[ri] + (t - ranges[ri].a)

      // captions: teaser line, then one line per sentence per part
      const lines: CapLine[] = [{ id: 't', part: 'teaser', words: words.slice(q[0], q[1] + 1).map(w => ({ w: w.w, a: +Math.max(0, w.a - ta).toFixed(3), b: +Math.min(td, w.b - ta).toFixed(3) })) }]
      ranges.forEach((r, ri) => {
        for (const [si, s] of sents.entries()) {
          if (s.b < r.a || s.a > r.b) continue
          const ws = words.slice(s.i0, s.i1 + 1).filter(w => (w.a + w.b) / 2 >= r.a && (w.a + w.b) / 2 <= r.b)
          if (ws.length) lines.push({ id: `m${si}_${ri}`, part: 'main', words: ws.map(w => ({ w: w.w, a: +toShort(ri, Math.max(w.a, r.a)).toFixed(3), b: +toShort(ri, Math.min(w.b, r.b)).toFixed(3) })) })
        }
      })
      // name tags. 16:9 shows everyone, so it names whoever speaks (the first time each person speaks in the main clip)
      const tagsWide: NameTag[] = []
      for (const person of speakers) {
        for (const [ri, r] of ranges.entries()) {
          const i = words.findIndex((w, k) => w.a >= r.a && w.a < r.b && speakerAt(k) === person.name)
          if (i >= 0) { const t = offs[ri] + (words[i].a - r.a); if (t < mainDur - 3) tagsWide.push({ name: person.name, role: [person.title, person.company].filter(Boolean).join(', '), t: Math.max(0.5, t + 0.3) }); break }
        }
      }
      // 9:16 follows the crop, so it names whoever is ON SCREEN (a listener in a close-up gets their own tag, not the speaker's)
      const known = new Map(speakers.map(s => [s.name.toLowerCase(), { name: s.name, role: [s.title, s.company].filter(Boolean).join(', ') }] as const))
      const speaking: Array<{ a: number; b: number; name: string }> = []
      ranges.forEach((r, ri) => words.forEach((w, k) => {
        if (w.a < r.a || w.a >= r.b) return
        const nm = speakerAt(k), a = offs[ri] + (w.a - r.a), b = offs[ri] + (Math.min(w.b, r.b) - r.a), last = speaking[speaking.length - 1]
        if (last && last.name === nm && a - last.b < 0.6) last.b = b; else speaking.push({ a, b, name: nm })
      }))
      const tags = screenTags(ranges, offs, known, cfg.tag_secs, speaking)
      const split: Array<[number, number]> = [
        ...teaser.pieces.filter(x => x.split).map(x => [x.a - ta, x.b - ta] as [number, number]),
        ...ranges.flatMap((r, ri) => r.pieces.filter(x => x.split).map(x => [toShort(ri, x.a), toShort(ri, x.b)] as [number, number])),
      ]
      const tp = teaser.pieces[0]
      const plan: ShortPlan = {
        v: 1, teaser, ranges, trans: TRANS, dur: { teaser: td, main: mainDur, total }, tags, tags_wide: tagsWide, split, hook: p.hook.slice(0, 80), keyword: p.keyword ?? '',
        rewind: { a: fr(Math.max(ranges[0].a, ta - 3)), b: tb, cropX: tp && !tp.split ? tp.crops[0].keys[0].x : null, cropW: tp && !tp.split ? tp.crops[0].w : null },
      }
      const sp = speakers.find(s => s.name.toLowerCase() === (p.speaker ?? '').toLowerCase())
      const { data: row, error } = await supabaseAdmin.from('session_video_shorts').insert({
        session_video_id: v.id, event_id: eventId, rank: ci, title: p.hook.slice(0, 120), summary: p.summary ?? null, why: p.why ?? null, score: p.score ?? null,
        start_s: ranges[0].a, speaker_id: sp?.id ?? null, plan, captions: lines, duration_s: +total.toFixed(2), status: 'queued',
      }).select('id').single()
      if (error) throw new Error(`Could not save a short: ${error.message}`)
      await enqueueShortJob(row.id as string, 'render')
      made++
    }
    await Promise.all(Array.from({ length: Math.min(3, picks.length) }, async () => { for (let ci = next++; ci < picks.length; ci = next++) await planOne(ci, picks[ci]) }))
    // the post descriptions: written to the event's style guide and checked against its rules (the renders are already running)
    await writeShortsText(v.id as string, undefined, log).catch(e => log(`Descriptions not written: ${(e as Error).message}`))
    await supabaseAdmin.from('session_videos').update({ shorts_status: 'ready', shorts_error: null, updated_at: new Date().toISOString() }).eq('id', v.id)
    await log(`${made} short${made === 1 ? '' : 's'} planned; rendering`)
  } finally { rmSync(dir, { recursive: true, force: true }) }
}
