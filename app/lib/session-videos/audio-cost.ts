/* Pure helpers for the Studio audio option: no Node modules, so the browser (Prepare card) can use them too. */

export const AUDO_CREDITS_PER_MIN = 5
export const AUDO_CENTS_PER_CREDIT = 1

/** The clean-up mode for a video: its own choice when set, otherwise the worker's default (SESSION_VIDEO_AUDIO, 'standard' until switched on). */
export type AudioMode = 'standard' | 'studio'
export const resolveAudioMode = (choice: unknown, envDefault: string | undefined): AudioMode => (choice === 'studio' || choice === 'standard' ? choice : envDefault === 'studio' ? 'studio' : 'standard')
/** What the last first-pass did with the sound, kept on the video (session_videos.audio_cleanup_report) and shown on the Prepare card. */
export type AudioReport = { requested: AudioMode; used: AudioMode; provider: 'ffmpeg' | 'audo'; minutes: number; credits: number; fell_back: boolean; reason: string | null; at: string }

/** Credits for a file of this length: 5 a minute, measured to the second and rounded UP to a whole credit (90 s = 8, 10 s = 1; checked against real jobs). */
export const audoCredits = (seconds: number): number => Math.max(1, Math.ceil(Math.round(seconds) * AUDO_CREDITS_PER_MIN / 60))
/** What a session costs in US dollars, for the screen ("about $1.25"). */
export const audoDollars = (seconds: number): number => audoCredits(seconds) * AUDO_CENTS_PER_CREDIT / 100

/** Part boundaries for an upload in parts: every part is `partSize` except the last. Pure, tested. */
export function partRanges(size: number, partSize: number): Array<{ n: number; start: number; end: number }> {
  const out: Array<{ n: number; start: number; end: number }> = []
  for (let start = 0, n = 1; start < size; start += partSize, n++) out.push({ n, start, end: Math.min(size, start + partSize) })
  return out
}

