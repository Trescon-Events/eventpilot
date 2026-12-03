import { rmSync } from 'node:fs'
import { join } from 'node:path'
import { supabaseAdmin } from '@/app/lib/supabase'
import { downloadToFile, uploadFile } from '@/app/lib/session-videos/storage'
import { logJob, type Job } from '@/app/lib/session-videos/jobs'
import { loudnorm, lowPriorityRun, makeScratch, run } from './ffmpeg-utils'
import { audioModeFor, cleanSessionAudio, saveAudioReport } from './audio-clean'
import type { EnhancePrep } from './enhance-prep'

/* audio_prep job: redo ONLY the sound of the first pass (after the producer switched a video between Standard and Studio audio, or after the
   Studio key/balance was fixed). The picture work (stabiliser, exposure, cleaned session) is NOT redone: the stored cleaned session is joined with
   the new sound into a fresh "cleaned video" file. A final render or shorts made earlier keep the old sound until they are made again. */

export async function runAudioPrep(job: Job): Promise<void> {
  const { data: v } = await supabaseAdmin.from('session_videos').select('id, event_id, enhance_prep').eq('id', job.session_video_id).single()
  const prep = (v?.enhance_prep ?? null) as EnhancePrep | null
  if (!v || !prep?.session_path || !prep.audio_path) throw new Error('The first pass has not finished for this video yet — wait for it (or Retry), then change the audio.')
  const dir = makeScratch(), log = (line: string) => logJob(job.id, line)
  try {
    const mode = await audioModeFor(v.id as string)
    await log(`Redoing the sound only (${mode === 'studio' ? 'Studio' : 'Standard'} audio); the picture is not touched`)
    await log('Downloading the original upload')
    const source = join(dir, 'source')
    await downloadToFile(prep.source_path, source)
    const r = await lowPriorityRun(() => cleanSessionAudio(source, dir, mode, log))
    const audio = await loudnorm(r.file, dir)
    await uploadFile(prep.audio_path, audio, 'audio/mp4')
    await log('Joining the new sound with the cleaned picture')
    const sessionLocal = join(dir, 'clean_session.mp4')
    await downloadToFile(prep.session_path, sessionLocal)
    const base = prep.audio_path.replace(/\/prep_audio\.m4a$/, ''), cleanKey = `${base}/clean.mp4`, clean = join(dir, 'clean.mp4')
    await run('ffmpeg', ['-y', '-v', 'error', '-i', sessionLocal, '-i', audio, '-map', '0:v:0', '-map', '1:a:0', '-c', 'copy', '-shortest', '-movflags', '+faststart', clean])
    await uploadFile(cleanKey, clean, 'video/mp4')
    await supabaseAdmin.from('session_videos').update({ enhance_prep: { ...prep, clean_path: cleanKey, at: new Date().toISOString() } }).eq('id', v.id)
    await saveAudioReport(v.id as string, r.report)
    await log(r.report.used === 'studio' ? `Done — Studio audio, ${r.report.credits} credits` : `Done — Standard audio${r.report.fell_back ? ` (Studio was not used: ${r.report.reason})` : ''}`)
    await log('A final render or shorts made before this keep the old sound: render the final again, or regenerate the shorts, to use the new sound')
  } finally { rmSync(dir, { recursive: true, force: true }) }
}
