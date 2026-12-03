/* Picking the sample clip shown for each detected voice (Name voices step). The producer matches a voice to a person by looking and listening, so
   the clip must be a stretch where ONLY that voice speaks, with the camera on that person when possible (a close-up, even in a one-camera
   setup where the operator zooms in on whoever is talking). Pure logic, tested; the worker (identify.ts) does the ffmpeg and the model checks.

   Why windows are trimmed: the automatic voice labels are only approximate at turn changes (a question and its answer are often a second apart),
   so each window keeps a margin inside the run, and is then CHECKED by listening (how many different people speak) and looking (what the shot is). */

export type VoiceSeg = { start: number; end: number; voice_id: string }
export type ClipWindow = { start: number; end: number; runStart: number; runEnd: number }
export type ShotKind = 'close' | 'medium' | 'wide' | 'none'
export type ClipCheck = { voices_heard: number; shot: ShotKind; people_visible: number }

/** Candidate windows for one voice, best first: the inside of each uninterrupted run of that voice (nothing from another voice between its
    segments), trimmed by `margin` at both ends, at most `maxWin` seconds long and centred in the run, longest runs first. */
export function voiceWindows(segments: VoiceSeg[], voiceId: string, o: { gap?: number; margin?: number; minSecs?: number; maxWin?: number; limit?: number } = {}): ClipWindow[] {
  const gap = o.gap ?? 0.8, margin = o.margin ?? 1.2, minSecs = o.minSecs ?? 5, maxWin = o.maxWin ?? 18, limit = o.limit ?? 8
  const runs: Array<{ start: number; end: number }> = []
  let run: { start: number; end: number } | null = null
  for (const s of [...segments].sort((a, b) => a.start - b.start || a.end - b.end)) {
    if (s.voice_id !== voiceId) { if (run) runs.push(run); run = null; continue }   // someone else spoke: the run ends here
    if (run && s.start - run.end <= gap) run.end = Math.max(run.end, s.end)
    else { if (run) runs.push(run); run = { start: s.start, end: s.end } }
  }
  if (run) runs.push(run)
  return runs
    .map(r => ({ r, inner: r.end - r.start - 2 * margin }))
    .filter(x => x.inner >= minSecs)
    .sort((a, b) => b.r.end - b.r.start - (a.r.end - a.r.start))
    .slice(0, limit)
    .map(({ r, inner }) => { const len = Math.min(maxWin, inner), start = r.start + margin + (inner - len) / 2; return { start: +start.toFixed(2), end: +(start + len).toFixed(2), runStart: r.start, runEnd: r.end } })
}

/** How good a checked window is as the sample for a voice. Only one person speaking matters most (a question and its answer in one clip is
    exactly what confuses the producer); then a close-up, then one person in the picture, then a little for length. */
export function clipScore(c: ClipCheck, seconds: number): number {
  const shot: Record<ShotKind, number> = { close: 40, medium: 25, wide: 8, none: 0 }
  return (c.voices_heard === 1 ? 100 : 0) + (shot[c.shot] ?? 0) + (c.people_visible === 1 ? 10 : 0) + Math.min(seconds, 18) / 18 * 5
}

/** The best checked window; `clean` = the clip really has one speaker (otherwise it is the best of a bad lot, and is said so in the log). */
export function bestWindow<T extends { window: ClipWindow; check: ClipCheck | null }>(items: T[]): { pick: T; clean: boolean } | null {
  if (!items.length) return null
  const scored = items.map(it => ({ it, score: it.check ? clipScore(it.check, it.window.end - it.window.start) : 0 }))
  scored.sort((a, b) => b.score - a.score)
  const top = scored[0].it
  return { pick: top, clean: !!top.check && top.check.voices_heard === 1 }
}

/** True when a window is good enough to stop looking: one speaker AND a close-up. */
export const isIdeal = (c: ClipCheck | null): boolean => !!c && c.voices_heard === 1 && c.shot === 'close'
