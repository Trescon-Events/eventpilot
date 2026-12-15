/* eslint-disable no-restricted-syntax -- the hex defaults are colours drawn into the VIDEO (captions, panels), not app theme colours */
/* Short clips (Opus-style shorts from a session video) — the pure logic shared by the worker, the API and the browser. No server imports.
   The caption timeline here is used BOTH by the live preview overlay in the browser and by the worker when it burns captions into the HD file,
   so what a producer sees while editing is exactly what gets exported. */

// ── types ─────────────────────────────────────────────────────────────────────
export type Seg = { start: number; end: number; voice_id: string; text: string }
/** One word with its time in the session (seconds), from the speech-to-text pass. */
export type Word = { w: string; a: number; b: number }
/** A caption word on the SHORT's own timeline (teaser → rewind → main). */
export type CapWord = { w: string; a: number; b: number }
/** One caption line = one sentence; the editor shows and edits these. */
export type CapLine = { id: string; part: 'teaser' | 'main'; words: CapWord[] }
export type Sent = { i0: number; i1: number; a: number; b: number; voice: string; text: string }
export type CropKey = { t: number; x: number; y: number }
export type Crop = { w: number; h: number; keys: CropKey[] }
/** A stretch of the vertical picture: one crop (a face) or a split screen (two crops stacked). Times in the session. */
export type Piece = { a: number; b: number; split: boolean; crops: Crop[]; who?: string[]; seen?: string[] }   // who: the people the 9:16 crop shows; seen: everyone whose face is in the camera's picture during this shot (what the 16:9 shows) — names matched to the speaker photos, when known
export type Range = { a: number; b: number; pieces: Piece[] }
export type NameTag = { name: string; role: string; t: number; dur?: number }

/** Name tags for a picture, `field` says which people it shows ('who' = the 9:16 crop, 'seen' = the whole camera picture of the 16:9). The same rule as the full video's lower thirds: the voice AND the picture must agree. A person is
    named only while THEY are on screen AND speaking (so a listener in a close-up never gets a tag, and never gets the speaker's). The tag
    starts 0.3 s into the first stretch where both hold and ends when the picture leaves them or after `maxSecs`; a stretch shorter than
    1.4 s is skipped; two tags never overlap (the second waits for the first, if its person is still shown). `speaking` = who is speaking when,
    on the main timeline. Times on the main timeline. */
export function screenTags(ranges: Range[], offs: number[], known: Map<string, { name: string; role: string }>, maxSecs: number, speaking: Array<{ a: number; b: number; name: string }>, field: 'who' | 'seen' = 'who'): NameTag[] {
  const segs: Array<{ a: number; b: number; people: string[] }> = []
  ranges.forEach((r, ri) => { for (const p of r.pieces) { const a = offs[ri] + (p.a - r.a), b = offs[ri] + (p.b - r.a); if (b > a) segs.push({ a, b, people: [...new Set(((field === 'seen' ? (p.seen ?? p.who) : p.who) ?? []).map(n => n.toLowerCase()).filter(n => known.has(n)))] }) } })
  const cands: Array<{ key: string; t: number; end: number }> = []
  for (const key of known.keys()) {
    const runs: Array<{ a: number; b: number }> = []
    let run: { a: number; b: number } | null = null
    for (const s of segs) {
      if (!s.people.includes(key)) { if (run) runs.push(run); run = null; continue }
      if (run && s.a - run.b < 0.05) run.b = s.b; else { if (run) runs.push(run); run = { a: s.a, b: s.b } }
    }
    if (run) runs.push(run)
    const talk = speaking.filter(x => x.name.toLowerCase() === key)
    for (const r of runs) {
      const sp = talk.find(x => x.b > r.a + 0.2 && x.a < r.b - 1)
      if (!sp) continue
      const t = Math.max(0.5, Math.max(r.a, sp.a) + 0.3)
      if (r.b - t >= 1.4) { cands.push({ key, t, end: r.b }); break }
    }
  }
  const out: NameTag[] = []; let free = 0
  for (const c of cands.sort((x, y) => x.t - y.t)) {
    const t = Math.max(c.t, free + 0.15), dur = Math.min(maxSecs, c.end - t - 0.05)
    if (dur < 1.4) continue
    const p = known.get(c.key)!; out.push({ name: p.name, role: p.role, t: +t.toFixed(2), dur: +dur.toFixed(2) }); free = t + dur
  }
  return out
}
/** The effect between a short's teaser and its clip (12 Dec 2026), picked once per shorts set. `xfade` is the ffmpeg transition, `hz` the pitch of the whoosh. */
export type ShortTransition = 'glitch' | 'blinds' | 'blinds_h' | 'smear'
export const SHORT_TRANSITIONS: Array<{ id: ShortTransition; label: string; blurb: string; xfade: string; hz: number }> = [
  { id: 'glitch', label: 'Digital glitch', blurb: 'The picture breaks into pixel blocks and resolves into the clip.', xfade: 'pixelize', hz: 2000 },
  { id: 'blinds', label: 'Vertical blinds', blurb: 'Vertical slices sweep the teaser away and reveal the clip.', xfade: 'hlslice', hz: 1800 },
  { id: 'blinds_h', label: 'Horizontal blinds', blurb: 'Horizontal strips slide through, like venetian blinds.', xfade: 'vdslice', hz: 2200 },
  { id: 'smear', label: 'Horizontal smear', blurb: 'The picture smears sideways into the clip, like a camera whip.', xfade: 'hblur', hz: 1600 },
]
export const DEFAULT_TRANSITION: ShortTransition = 'glitch'
export const isTransition = (v: unknown): v is ShortTransition => SHORT_TRANSITIONS.some(t => t.id === v)

/** Everything the worker needs to render a short, worked out once by the plan job. Times in the session unless stated. */
export type ShortPlan = {
  v: 1
  teaser: Range
  ranges: Range[]                         // the main clip: one or more parts of the session, joined with cuts
  rewind: { a: number; b: number; cropX: number | null; cropW: number | null }
  trans: number                           // transition length (s): the rewind, or the chosen effect's duration slot
  transition?: ShortTransition            // the effect between the teaser and the clip, chosen once per shorts set (absent = the old rewind)
  dur: { teaser: number; main: number; total: number }
  tags: NameTag[]                         // name tags for the 9:16 picture: who is ON SCREEN (older plans: who was speaking), t on the MAIN timeline
  tags_wide?: NameTag[]                   // name tags for the 16:9 picture, which shows everyone: who is speaking
  tags_off?: string[]                     // people (lower-case names) whose name tag the producer switched off, in both formats
  split: Array<[number, number]>          // where the 9:16 picture is a split screen, on the SHORT's timeline (captions move to the seam)
  hook: string; keyword: string
}
export type ShortsConfig = {
  clip_count: number
  max_seconds: number
  guidance: string
  mark_url: string | null                 // logo overlay (any PNG/JPG, square or rectangular) shown during the main clip
  mark_pos: Record<'9x16' | '16x9', MarkPos>   // where and how big, per format (fractions of the frame)
  mark_in: number                         // seconds after the main clip starts before the logo animates in
  mark_out: number                        // seconds before the end it animates out (0 = stays to the last frame)
  guidance_history: Array<{ text: string; at: string; by: string | null }>   // earlier saved versions of the guidance (newest first)
  cover_logo_url: string | null           // logo on the cover images
  cover_logo_pos: Record<'9x16' | '16x9', MarkPos>   // where and how big on each cover (fractions of the cover)
  music_url: string | null                // music under the teaser
  music_level: number                     // 0–1, steady level under the teaser
  accent: string                          // highlight colour (current caption word, hook keyword)
  panel: string                           // dark panel colour
  tag_name: string                        // name tag: the person's name
  tag_role: string                        // name tag: title and company
  tag_bar: string                         // name tag: the bar on its left edge
  tag_secs: number                        // how long a name tag stays on screen (s)
  split_enabled: boolean
  split_min_shot: number                  // a split screen needs a camera shot at least this long (s)
  split_long_wide: number                 // …and a reason: a handover in the shot, or a wide shot at least this long (s)
}

/** Logo box: top-left corner (x, y) and width (w), each as a fraction of the frame; the height follows the logo's own shape. */
export type MarkPos = { x: number; y: number; w: number }
export const MARK_DEFAULTS: Record<'9x16' | '16x9', MarkPos> = { '9x16': { x: 0.84, y: 0.02, w: 0.09 }, '16x9': { x: 0.935, y: 0.035, w: 0.045 } }
/** Cover logo: top centre on the 9:16 cover, top left on the 16:9 cover (where it always was). */
export const COVER_LOGO_DEFAULTS: Record<'9x16' | '16x9', MarkPos> = { '9x16': { x: 0.3611, y: 0.0313, w: 0.2778 }, '16x9': { x: 0.05, y: 0.0667, w: 0.1719 } }

export const SHORTS_DEFAULTS: ShortsConfig = {
  clip_count: 6, max_seconds: 165,
  guidance: `- Never feature anything that puts the event, its host city or country, its organisers, partners or sponsors in a negative light — not in the clip and not in the teaser. Positive remarks about them are welcome and can be featured (also in the teaser), but don't go looking for them: what makes viewers want to watch comes first.
- Stay clear of deeply controversial material: politics, religion, attacks on governments or on named people or companies, or anything that could embarrass a speaker if quoted out of context. Ordinary business views (markets, investment flows, competition between hubs) are fine.
- Speakers are senior people: nothing that makes anyone look bad (stumbles, awkward moments).`,
  mark_url: null, mark_pos: MARK_DEFAULTS, cover_logo_pos: COVER_LOGO_DEFAULTS, mark_in: 2.5, mark_out: 2.5, guidance_history: [], cover_logo_url: null, music_url: null, music_level: 0.14,
  accent: '#29E9D7', panel: '#0b2329', tag_name: '#ffffff', tag_role: '#b9d6da', tag_bar: '#29E9D7', tag_secs: 4.8,
  split_enabled: true, split_min_shot: 4, split_long_wide: 10,
}

const num = (v: unknown, lo: number, hi: number, d: number) => { const n = Number(v); return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d }
const str = (v: unknown, d: string | null, max = 4000) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : d)
const hex = (v: unknown, d: string) => (typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v) ? v : d)
/** Saved config (any shape) → a complete, safe config. */
export function mergeShortsConfig(raw: unknown): ShortsConfig {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>, d = SHORTS_DEFAULTS
  return {
    clip_count: Math.round(num(r.clip_count, 1, 12, d.clip_count)), max_seconds: Math.round(num(r.max_seconds, 30, 175, d.max_seconds)),
    guidance: str(r.guidance, d.guidance)!, mark_url: str(r.mark_url, null, 1000),
    mark_pos: markPos(r.mark_pos), cover_logo_pos: markPos(r.cover_logo_pos, COVER_LOGO_DEFAULTS), mark_in: num(r.mark_in, 0, 30, d.mark_in), mark_out: num(r.mark_out, 0, 30, d.mark_out),
    guidance_history: (Array.isArray(r.guidance_history) ? r.guidance_history : []).filter((h): h is { text: string; at: string; by: string | null } => !!h && typeof h.text === 'string' && typeof h.at === 'string')
      .slice(0, 20).map(h => ({ text: h.text.slice(0, 4000), at: h.at, by: typeof h.by === 'string' ? h.by.slice(0, 120) : null })), cover_logo_url: str(r.cover_logo_url, null, 1000), music_url: str(r.music_url, null, 1000),
    music_level: num(r.music_level, 0, 1, d.music_level), accent: hex(r.accent, d.accent), panel: hex(r.panel, d.panel),
    tag_name: hex(r.tag_name, d.tag_name), tag_role: hex(r.tag_role, d.tag_role), tag_bar: hex(r.tag_bar, hex(r.accent, d.tag_bar)), tag_secs: num(r.tag_secs, 2, 10, d.tag_secs),
    split_enabled: typeof r.split_enabled === 'boolean' ? r.split_enabled : d.split_enabled,
    split_min_shot: num(r.split_min_shot, 1, 30, d.split_min_shot), split_long_wide: num(r.split_long_wide, 2, 120, d.split_long_wide),
  }
}

function markPos(raw: unknown, defaults: Record<'9x16' | '16x9', MarkPos> = MARK_DEFAULTS): Record<'9x16' | '16x9', MarkPos> {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, Partial<MarkPos> | undefined>
  const one = (k: '9x16' | '16x9') => {
    const d = defaults[k], v = r[k] ?? {}
    const w = num(v.w, 0.02, 0.6, d.w)
    return { x: num(v.x, 0, 1 - w, d.x), y: num(v.y, 0, 0.98, d.y), w }
  }
  return { '9x16': one('9x16'), '16x9': one('16x9') }
}
/** When a new guidance text is saved, the one it replaces goes to the top of the history (identical texts are not repeated). */
export function withGuidanceHistory(prev: ShortsConfig | null, next: ShortsConfig, by: string | null, at = new Date().toISOString()): ShortsConfig {
  const hist = (prev?.guidance_history ?? []).slice()
  if (prev && prev.guidance !== next.guidance && !hist.some(h => h.text === prev.guidance)) hist.unshift({ text: prev.guidance, at, by })
  return { ...next, guidance_history: hist.slice(0, 20) }
}

// ── words ─────────────────────────────────────────────────────────────────────
export const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9']/g, '')
export const fmtClock = (t: number) => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}`
const endsSentence = (w: string) => /[.?!]["']?$/.test(w)

/** Speech-to-text sometimes capitalises ordinary words mid-sentence ("a Race that"): lower-case a word that isn't a sentence start or "I" when the
    same word is lower-case more often than capitalised elsewhere in the session. Names stay as they are. Returns new objects. */
export function fixCaps(words: Word[]): Word[] {
  const low = new Map<string, number>(), cap = new Map<string, number>()
  for (const w of words) { const k = norm(w.w); if (/^[a-z]/.test(w.w)) low.set(k, (low.get(k) ?? 0) + 1); else if (/^[A-Z][a-z]/.test(w.w)) cap.set(k, (cap.get(k) ?? 0) + 1) }
  return words.map((w, i) => {
    const k = norm(w.w)
    return i > 0 && /^[A-Z][a-z]/.test(w.w) && !endsSentence(words[i - 1].w) && k !== 'i' && (low.get(k) ?? 0) > (cap.get(k) ?? 0) ? { ...w, w: w.w[0].toLowerCase() + w.w.slice(1) } : w
  })
}

/** Word timings often run into the pause after a word (or start inside the pause before it). Trim them back to the measured pauses. */
export function trimToPauses(words: Word[], pauses: Array<[number, number]>): Word[] {
  const out = words.map(w => ({ ...w }))
  for (const [x, y] of pauses) {
    if (y - x < 0.3) continue
    for (const w of out) {
      if (w.a < x - 0.05 && w.b > x + 0.15) w.b = x + 0.1
      else if (w.a >= x - 0.05 && w.a < y - 0.15 && w.b > y) w.a = y - 0.06
    }
  }
  return out
}

/** Where each change of speaker falls. The transcript knows speakers only per ~24 s phrase; the exact handover is the first words of the new
    speaker's phrase found among the timed words near the change (falls back to the longest pause within ±3 s, then the phrase boundary).
    Returns, per segment, the session time its speaker's turn ends. */
export function turnEnds(segs: Seg[], words: Word[], pauses: Array<[number, number]>, firstWordOverride: Record<number, number> = {}): number[] {
  return segs.map((s, i) => {
    if (i === segs.length - 1 || segs[i + 1].voice_id === s.voice_id) return s.end
    let k = firstWordOverride[i] ?? -1
    if (k < 0) {
      const head = segs[i + 1].text.split(/\s+/).map(norm).filter(Boolean).slice(0, 4)
      const near = words.findIndex(w => w.a >= s.end)
      if (head.length >= 3 && near >= 0) {
        let best = -1, score = 0
        for (let j = Math.max(0, near - 25); j <= Math.min(words.length - head.length, near + 25); j++) {
          let m = 0; for (let q = 0; q < head.length; q++) if (norm(words[j + q].w) === head[q]) m++
          if (m > score || (m === score && best >= 0 && Math.abs(j - near) < Math.abs(best - near))) { score = m; best = j }
        }
        if (score >= 3) k = best
      }
    }
    if (k > 0) { while (k > 1 && norm(words[k - 1].w) === norm(words[k].w)) k--; return (words[k - 1].b + words[k].a) / 2 }   // a stutter belongs to the new speaker
    const p = pauses.filter(([x, y]) => y > s.end - 3 && x < s.end + 3).sort((u, v) => (v[1] - v[0]) - (u[1] - u[0]))[0]
    return p ? (p[0] + p[1]) / 2 : s.end
  })
}
/** Segment index for each word, given turnEnds(). */
export function segOfWords(words: Word[], ends: number[]): number[] {
  let i = 0
  return words.map(w => { const mid = (w.a + w.b) / 2; while (i < ends.length - 1 && mid >= ends[i]) i++; return i })
}

/** Sentences — the unit the editor picks clips from. A sentence ends at . ? ! , a change of speaker, or a pause over 1.5 s. */
export function sentences(words: Word[], voiceOfWord: (i: number) => string): Sent[] {
  const out: Sent[] = []
  for (let i = 0, s0 = 0; i < words.length; i++) {
    const nx = words[i + 1]
    if (!nx || endsSentence(words[i].w) || voiceOfWord(i + 1) !== voiceOfWord(i) || nx.a - words[i].b > 1.5) {
      out.push({ i0: s0, i1: i, a: words[s0].a, b: words[i].b, voice: voiceOfWord(s0), text: words.slice(s0, i + 1).map(w => w.w).join(' ') }); s0 = i + 1
    }
  }
  return out
}

/** Where a cut before word i starts. Word timings can run a second or more late on a drawn-out word, so with the measured silences (`pauses`)
    the cut goes back into the gap after the previous word: to just before the speech resumes when there is a measured silence there, otherwise
    up to 1.5 s back, but never into the previous word. Without `pauses`, just outside the word as before. */
export function cutBefore(words: Word[], i: number, pauses?: Array<[number, number]>): number {
  const lo = i > 0 ? words[i - 1].b + 0.05 : 0, a = words[i].a
  if (!pauses) return Math.max(lo - 0.02, a - 0.22)
  const gap = pauses.filter(([, y]) => y > lo && y <= a + 0.3).pop()
  return gap ? Math.max(lo, gap[1] - 0.15) : Math.max(lo, a - 1.5)
}
/** Where a word really stops, from the loudness (20 ms steps): word timings often end a word 0.2–0.4 s early, so a cut on the timing clips
    its last syllable. The word's own level is the median over its timed span; the end is where the level stays at least 6 dB below it for
    60 ms (a brief dip on a consonant is not the end), plus a short tail. Null when it never does in the window (the caller keeps its cut). */
export function speechEnd(lv: Array<{ t: number; db: number }>, a: number, b: number): number | null {
  const own = lv.filter(x => x.t >= a && x.t <= b).map(x => x.db).sort((p, q) => p - q)
  if (!own.length) return null
  const quiet = own[Math.floor(own.length / 2)] - 6
  const after = lv.filter(x => x.t > b - 0.02)
  for (let k = 0; k < after.length; k++) {
    const run = after.slice(k).filter(x => x.t < after[k].t + 0.06 - 1e-6)
    if (run.length >= 3 && run.every(x => x.db < quiet) && after[after.length - 1].t >= after[k].t + 0.04 - 1e-6) return after[k].t + 0.05
  }
  return null
}

/** The cut after word i: just outside it, never into the next word. */
export const cutAfter = (words: Word[], i: number) => Math.min(i < words.length - 1 ? words[i + 1].a - 0.03 : words[i].b + 0.35, words[i].b + 0.35)

/** Where a quoted line (the teaser) sits among the words: best ≥70% token match within [from, to]. */
export function findQuote(words: Word[], q: string, from: number, to: number): [number, number] | null {
  const qt = q.split(/\s+/).map(norm).filter(Boolean); if (qt.length < 3) return null
  let best = -1, score = 0
  for (let i = Math.max(0, from); i <= to - qt.length + 1; i++) {
    let m = 0; for (let k = 0; k < qt.length; k++) if (norm(words[i + k]?.w ?? '') === qt[k]) m++
    if (m > score) { score = m; best = i }
  }
  return best >= 0 && score / qt.length >= 0.7 ? [best, best + qt.length - 1] : null
}

// ── captions ──────────────────────────────────────────────────────────────────
/** Caption groups: up to 3 words / 15 characters, broken after punctuation. */
export function captionGroups(words: CapWord[]): CapWord[][] {
  const out: CapWord[][] = []; let cur: CapWord[] = []
  for (const w of words) {
    if (!w.w.trim()) continue
    cur.push(w)
    if (cur.length >= 3 || cur.map(x => x.w).join(' ').length >= 15 || /[.,?!;:]$/.test(w.w)) { out.push(cur); cur = [] }
  }
  if (cur.length) out.push(cur)
  return out
}
export type CaptionFrame = { a: number; b: number; words: string[]; hi: number }
/** The full caption timeline: which words are on screen and which one is highlighted, for every moment. Lines never merge into one group. */
export function captionTimeline(lines: CapLine[], total: number): CaptionFrame[] {
  const out: CaptionFrame[] = []
  const all = lines.flatMap(l => captionGroups(l.words).map(g => ({ g })))
  all.forEach(({ g }, gi) => {
    g.forEach((w, wi) => {
      const next = wi < g.length - 1 ? g[wi + 1].a : gi < all.length - 1 ? all[gi + 1].g[0].a : w.b + 0.4
      const end = Math.min(total, next - w.b > 0.7 ? w.b + 0.35 : next)
      const start = Math.max(0, out.length ? Math.max(out[out.length - 1].b, w.a) : w.a)
      if (end > start + 0.01) out.push({ a: start, b: end, words: g.map(x => x.w), hi: wi })
    })
  })
  return out
}
/** The frame showing at time t (binary search), or null between captions. */
export function frameAt(tl: CaptionFrame[], t: number): CaptionFrame | null {
  let lo = 0, hi = tl.length - 1
  while (lo <= hi) { const m = (lo + hi) >> 1; if (tl[m].b <= t) lo = m + 1; else if (tl[m].a > t) hi = m - 1; else return tl[m] }
  return null
}

/** A producer edited a caption line's text. Same number of words: each keeps its timing. Different number: the line's time span is shared
    out again by word length. Empty text clears the line (the time stays silent). */
export function editLine(line: CapLine, text: string): CapLine {
  const toks = text.split(/\s+/).map(s => s.trim()).filter(Boolean).slice(0, 200)
  if (!line.words.length) return { ...line, words: [] }
  if (toks.length === line.words.length) return { ...line, words: line.words.map((w, i) => ({ ...w, w: toks[i] })) }
  const a = line.words[0].a, b = line.words[line.words.length - 1].b
  const wt = toks.map(t => t.length + 1), W = wt.reduce((x, y) => x + y, 0) || 1
  let c = 0
  return { ...line, words: toks.map((t, i) => { const wa = a + (b - a) * c / W; c += wt[i]; return { w: t, a: +wa.toFixed(3), b: +(a + (b - a) * c / W).toFixed(3) } }) }
}
export const lineText = (l: CapLine) => l.words.map(w => w.w).join(' ')

/** Validates caption lines coming from the browser against the saved ones: same ids and parts, times untouched except through editLine. */
export function applyCaptionEdits(saved: CapLine[], edits: Array<{ id: string; text: string }>): CapLine[] {
  const byId = new Map(edits.filter(e => e && typeof e.id === 'string' && typeof e.text === 'string').map(e => [e.id, e.text.slice(0, 2000)]))
  return saved.map(l => (byId.has(l.id) && byId.get(l.id) !== lineText(l) ? editLine(l, byId.get(l.id)!) : l))
}

/** Is the 9:16 picture a split screen at this moment of the short? (captions sit in the seam then) */
export const isSplitAt = (split: Array<[number, number]>, t: number) => split.some(([a, b]) => t >= a && t < b)
