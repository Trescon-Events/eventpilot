import { statSync } from 'node:fs'
import { join } from 'node:path'
import { AudoError, audoBalance, audoConfigured, audoCredits, audoEnhanceFile, resolveAudioMode, type AudioMode, type AudioReport } from '@/app/lib/session-videos/audio-provider'
import { supabaseAdmin } from '@/app/lib/supabase'
import { probe, run } from './ffmpeg-utils'
import { enhanceAudio } from './enhance'

/* The sound clean-up of the first pass, in ONE place (enhance-prep.ts and compose.ts both call it).
   standard = the built-in ffmpeg chain (enhance.ts VOICE_CHAIN), as always.
   studio   = the session's ORIGINAL sound goes to Audo once (full strength); the result then takes the same loudness step as before.
   Studio never stops a video: no key, a low balance, an error or a result that looks wrong all fall back to the standard chain, and the reason is
   kept in the report. Only the sound is touched; the picture work is unchanged. Returns the cleaned file (before the loudness step). */

const MAX_STUDIO_SECONDS = 4 * 3600   // beyond this the standard chain is used (a runaway upload must not spend credits)

/** The mode for a video: its own choice, else the worker default. */
export async function audioModeFor(videoId: string): Promise<AudioMode> {
  const { data } = await supabaseAdmin.from('session_videos').select('audio_cleanup').eq('id', videoId).maybeSingle()
  return resolveAudioMode(data?.audio_cleanup, process.env.SESSION_VIDEO_AUDIO)
}

export async function cleanSessionAudio(source: string, dir: string, mode: AudioMode, log: (line: string) => unknown): Promise<{ file: string; report: AudioReport }> {
  const at = new Date().toISOString()
  const info = await probe(source).catch(() => null), minutes = info ? info.duration / 60 : 0
  const standard = async (reason: string | null) => {
    if (reason) await log(`Studio audio not used — the standard clean-up is used instead (${reason})`)
    const file = await enhanceAudio(source, dir)
    return { file, report: { requested: mode, used: 'standard', provider: 'ffmpeg', minutes: +minutes.toFixed(1), credits: 0, fell_back: mode === 'studio', reason, at } satisfies AudioReport }
  }
  if (mode !== 'studio') return standard(null)
  try {
    if (!audoConfigured()) throw new AudoError('AUDO_API_KEY is not set on this worker', 'no_key')
    if (!info || !info.duration) throw new AudoError('could not read the length of the session', 'probe')
    if (info.duration > MAX_STUDIO_SECONDS) throw new AudoError('the session is longer than 4 hours', 'too_long')
    const need = audoCredits(info.duration), balance = await audoBalance()
    if (balance < need) throw new AudoError(`Audo balance too low: ${balance} credits, ${need} needed`, 'balance')
    await log('Studio audio: taking the original sound out of the upload')
    const input = join(dir, 'studio_in.flac'), output = join(dir, 'studio_out.flac')
    await run('ffmpeg', ['-y', '-v', 'error', '-i', source, '-vn', '-ac', '1', '-ar', '48000', '-c:a', 'flac', input])
    const r = await audoEnhanceFile(input, output, log, { maxCredits: need + 5 })
    // the result must look like the same recording: same length (±1.5 s) and not near-empty (silence compresses to almost nothing)
    const got = Number((await run('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', output])).trim())
    if (!(Math.abs(got - info.duration) <= 1.5)) throw new AudoError(`the cleaned sound is ${got.toFixed(1)} s long, expected ${info.duration.toFixed(1)} s`, 'length')
    if (statSync(output).size < statSync(input).size * 0.2) throw new AudoError('the cleaned sound looks empty', 'empty')
    await log(`Studio audio: done — ${r.credits} credits (about $${(r.credits / 100).toFixed(2)})`)
    return { file: output, report: { requested: mode, used: 'studio', provider: 'audo', minutes: +minutes.toFixed(1), credits: r.credits, fell_back: false, reason: null, at } }
  } catch (e) { return standard(e instanceof Error ? e.message.slice(0, 240) : String(e)) }
}

/** Keeps the report on the video (what the Prepare card shows). */
export async function saveAudioReport(videoId: string, report: AudioReport): Promise<void> {
  await supabaseAdmin.from('session_videos').update({ audio_cleanup_report: report }).eq('id', videoId)
}
