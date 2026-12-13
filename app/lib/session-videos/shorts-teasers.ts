/* Shorts — teaser options (11 Dec 2026). Pure logic, no I/O (the Gemini call lives in worker/session-video/shorts-plan.ts).
   For each clip the editor model writes ~8 candidate opening lines; code throws out the ones that cannot stand alone and keeps the best 5,
   which the producer chooses from on the Shorts page BEFORE any short is built. The proposal is stored in session_videos.shorts_draft. */

import type { ShortTransition } from './shorts-logic'

/** A sentence of the clip, as the producer sees it when picking their own line. i0/i1 are WORD indices into the session's timed words. */
export type DraftSentence = { i0: number; i1: number; at: number; text: string }
export type TeaserOption = { i0: number; i1: number; at: number; text: string; angle: string; why: string; score: number }
/** null = the top option; a number = that option; { s0, s1 } = the producer's own line: clip sentences s0..s1 (one or two sentences). */
export type TeaserChoice = number | { s0: number; s1: number } | null
export type DraftClip = {
  id: number; hook: string; keyword: string; summary: string; speaker: string; why: string; score: number
  parts: Array<{ f: number; l: number; i0: number; i1: number }>
  start_at: number; end_at: number
  sentences: DraftSentence[]; options: TeaserOption[]; choice: TeaserChoice
}
export type Draft = { v: 1; created_at: string; approved_at?: string; transition?: ShortTransition; clips: DraftClip[] }

export const OPTION_COUNT = 5
export const ASKED_COUNT = 8
const MIN_WORDS = 8, MAX_WORDS = 28

/** Lines that lean on something said earlier, or are fragments. Rejected in code whatever the model says about them. */
const LEANING_START = /^(but|because|which|that'?s|that|this|these|those|they|them|their|it|it'?s|he|she|also|however|therefore|thus|for example|for instance|in addition|as a result)\b/i
const LEANING_PHRASE = /\b(as i (said|mentioned)|as we (said|discussed|mentioned)|like i said|i mentioned|that'?s why|which is why|earlier|as you (said|mentioned)|you just (said|mentioned))\b/i

const wc = (t: string) => t.split(/\s+/).filter(Boolean).length

export function buildTeaserPrompt(clip: { hook: string; summary: string; why: string }, sentences: DraftSentence[], clock: (s: number) => string): string {
  const text = sentences.map((s, i) => `#${i} [${clock(s.at)}] ${s.text}`).join('\n')
  return `You write the opening hook (teaser) for short vertical videos from a fintech conference. The teaser is a line taken from INSIDE the clip and played first, for 3-9 seconds, then the video moves on with a short transition effect and the whole clip plays. It decides whether a scroller stops or swipes on.

CLIP: "${clip.hook}" — ${clip.summary}
Why it was picked: ${clip.why}

CLIP TRANSCRIPT (numbered sentences):
${text}

Give ${ASKED_COUNT} DIFFERENT teaser options. Each is ONE sentence, or two directly consecutive sentences (to = from or from + 1), from the transcript above, ${MIN_WORDS}-${MAX_WORDS} words in total. No sentence may appear in two options; draw them from different parts of the clip.

What makes a great teaser: it opens a loop the viewer needs closed. A claim they want explained, a surprising number, a contrarian or uncomfortable statement, a vivid image or story beat, a bold prediction, a sharp question. It makes them think "wait, why?" or "really?". It must NOT give away the answer or the conclusion.
Hard rules: it must make complete sense to a stranger who has seen nothing else. Never a line that leans on earlier context ("so they're looking for…", "that's why…", "as I mentioned", "they", "this", "it" or "those" pointing at something not in the line). Never a fragment, a transition, a greeting, a thank-you or filler. Make the options genuinely different in angle.
Mark each option honestly: standalone (true only if a stranger fully understands it with no context), leans_on_context (true if it depends on something said earlier), hook_score (1-10: how strongly it would stop a scroller).
Reply ONLY with JSON: {"options":[{"from":N,"to":N,"angle":"2-4 words","why":"one short line: why a viewer keeps watching","standalone":true,"leans_on_context":false,"hook_score":8}]}`
}

type RawOption = { from?: number; to?: number; angle?: string; why?: string; standalone?: boolean; leans_on_context?: boolean; hook_score?: number }

/** Keeps the options that can stand alone, drops overlaps and repeats, returns the best OPTION_COUNT ordered best first. */
export function filterTeaserOptions(raw: RawOption[], sentences: DraftSentence[]): TeaserOption[] {
  const scored: Array<TeaserOption & { s0: number; s1: number }> = []
  for (const o of raw) {
    const s0 = Number(o.from), s1 = Number(o.to)
    if (!Number.isInteger(s0) || !Number.isInteger(s1) || s1 < s0 || s1 - s0 > 1 || !sentences[s0] || !sentences[s1]) continue
    if (o.standalone === false || o.leans_on_context === true) continue
    const text = sentences.slice(s0, s1 + 1).map(s => s.text).join(' ').trim(), n = wc(text)
    if (n < MIN_WORDS || n > MAX_WORDS) continue
    if (LEANING_START.test(text) || LEANING_PHRASE.test(text)) continue
    scored.push({ i0: sentences[s0].i0, i1: sentences[s1].i1, at: sentences[s0].at, text, angle: String(o.angle ?? '').slice(0, 40), why: String(o.why ?? '').slice(0, 200), score: Math.max(1, Math.min(10, Number(o.hook_score) || 5)), s0, s1 })
  }
  scored.sort((a, b) => b.score - a.score)
  const used = new Set<number>(), out: TeaserOption[] = []
  for (const o of scored) {
    let clash = false; for (let k = o.s0; k <= o.s1; k++) if (used.has(k)) clash = true
    if (clash) continue
    for (let k = o.s0; k <= o.s1; k++) used.add(k)
    const { s0: _s0, s1: _s1, ...keep } = o; void _s0; void _s1
    out.push(keep); if (out.length >= OPTION_COUNT) break
  }
  return out
}

/** The word range of the teaser to build for a clip, or null when the clip has no usable teaser (it is then skipped). */
export function chosenTeaserRange(c: DraftClip): [number, number] | null {
  const ch = c.choice
  if (ch && typeof ch === 'object') {
    const a = c.sentences[ch.s0], b = c.sentences[ch.s1]
    return a && b && ch.s1 >= ch.s0 && ch.s1 - ch.s0 <= 1 ? [a.i0, b.i1] : null
  }
  const o = c.options[typeof ch === 'number' ? ch : 0] ?? c.options[0]
  return o ? [o.i0, o.i1] : null
}

/** Validates a choice sent by the browser. Returns the clean value or throws. */
export function parseChoice(x: unknown, c: DraftClip): TeaserChoice {
  if (x === null || x === undefined) return null
  if (typeof x === 'number' && Number.isInteger(x) && c.options[x]) return x
  if (x && typeof x === 'object') {
    const { s0, s1 } = x as { s0?: unknown; s1?: unknown }
    if (Number.isInteger(s0) && Number.isInteger(s1) && (s1 as number) >= (s0 as number) && (s1 as number) - (s0 as number) <= 1 && c.sentences[s0 as number] && c.sentences[s1 as number]) return { s0: s0 as number, s1: s1 as number }
  }
  throw new Error('That teaser choice is not valid.')
}
