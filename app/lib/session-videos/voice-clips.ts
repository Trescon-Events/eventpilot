/* Picking the sample clip shown for each detected voice (Name voices step). The producer matches a voice to a person by looking and listening, so
   the clip must be a stretch where ONLY that voice speaks, with the camera on that person when possible (a close-up, even in a one-camera
   setup where the operator zooms in on whoever is talking). Pure logic, tested; the worker (identify.ts) does the ffmpeg and the model checks.

   Why windows are trimmed: the automatic voice labels are only approximate at turn changes (a question and its answer are often a second apart),
   so each window keeps a margin inside the run, and is then CHECKED by listening (how many different people speak) and looking (what the shot is). */

export type VoiceSeg = { start: number; end: number; voice_id: string }
export type ClipWindow = { start: number; end: number; runStart: number; runEnd: number }
export type ShotKind = 'close' | 'medium' | 'wide' | 'none'
/** What listening to and watching a candidate clip found. speaker_on_screen: the person heard speaking is the one shown (mouth moving with the voice), not a listener or nobody. */
export type ClipCheck = { voices_heard: number; speaker_on_screen: boolean; shot: ShotKind; people_visible: number; who?: string | null }   // who: the session speaker shown talking (matched to the photos), when the photos are known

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
    exactly what confuses the producer), then that the person on screen IS the one speaking (the camera on the listener makes the producer pick the
    wrong name), then a close-up, then one person in the picture, then a little for length. */
export function clipScore(c: ClipCheck, seconds: number): number {
  const shot: Record<ShotKind, number> = { close: 40, medium: 25, wide: 8, none: 0 }
  return (c.voices_heard === 1 ? 100 : 0) + (c.speaker_on_screen ? 70 : 0) + (shot[c.shot] ?? 0) + (c.people_visible === 1 ? 10 : 0) + Math.min(seconds, 18) / 18 * 5
}

/** The best checked window; `clean` = the clip really has one speaker (otherwise it is the best of a bad lot, and is said so in the log). */
export function bestWindow<T extends { window: ClipWindow; check: ClipCheck | null }>(items: T[]): { pick: T; clean: boolean } | null {
  if (!items.length) return null
  const scored = items.map(it => ({ it, score: it.check ? clipScore(it.check, it.window.end - it.window.start) : 0 }))
  scored.sort((a, b) => b.score - a.score)
  const top = scored[0].it
  return { pick: top, clean: !!top.check && top.check.voices_heard === 1 }
}

/** True when a window is good enough to stop looking: one speaker, that speaker alone on screen, in a close or medium shot. */
export const isIdeal = (c: ClipCheck | null): boolean => !!c && c.voices_heard === 1 && c.speaker_on_screen && c.people_visible === 1 && (c.shot === 'close' || c.shot === 'medium')

/** The sample for EVERY voice at once, so that two voices never get clips of the same person. Each voice's windows vote for who is talking on
    screen (matched to the speaker photos); the voices are given different people, strongest vote first; then each voice picks its best window
    among those showing its own person (windows that show someone else are pushed down). Without any names it is the plain best window per voice. */
export function chooseSamples<T extends { window: ClipWindow; check: ClipCheck | null }>(perVoice: Record<string, T[]>, expected: Record<string, string | null> = {}): Record<string, { pick: T; clean: boolean; who: string | null }> {
  const votes: Array<{ voice: string; who: string; n: number }> = []
  for (const [voice, items] of Object.entries(perVoice)) {
    const tally = new Map<string, number>()
    for (const it of items) { const c = it.check; if (c && c.voices_heard === 1 && c.speaker_on_screen && c.who) tally.set(c.who, (tally.get(c.who) ?? 0) + 1) }
    for (const [who, n] of tally) votes.push({ voice, who, n })
  }
  // who each voice IS, when the transcript already says (the moderator asks the questions and names the guests): that wins over what a picture check
  // seems to show, because judging whose lips move is the least reliable part. Otherwise the strongest votes decide.
  const identity = new Map<string, string>(), taken = new Set<string>()
  for (const [voice, who] of Object.entries(expected)) if (who && perVoice[voice] && !taken.has(who)) { identity.set(voice, who); taken.add(who) }
  for (const v of votes.sort((a, b) => b.n - a.n)) if (!identity.has(v.voice) && !taken.has(v.who)) { identity.set(v.voice, v.who); taken.add(v.who) }
  const out: Record<string, { pick: T; clean: boolean; who: string | null }> = {}
  for (const [voice, items] of Object.entries(perVoice)) {
    if (!items.length) continue
    const mine = identity.get(voice) ?? null
    const scored = items.map(it => {
      const c = it.check; let score = c ? clipScore(c, it.window.end - it.window.start) : 0
      if (mine && c?.who) score += c.who === mine ? 120 : -200      // the person shown must be this voice's person
      return { it, score }
    }).sort((a, b) => b.score - a.score)
    const top = scored[0].it
    out[voice] = { pick: top, clean: !!top.check && top.check.voices_heard === 1, who: top.check?.who ?? mine }
  }
  return out
}
