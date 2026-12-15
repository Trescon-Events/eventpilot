import type { Piece, ShortPlan } from '@/app/lib/session-videos/shorts-logic'
import { SHORT_TRANSITIONS } from '@/app/lib/session-videos/shorts-logic'
import { FPS, SRC_H, SRC_W, fr, vertChain, wideChain } from './shorts-layout'

/* The effect between a short's teaser and its clip (12 Dec 2026). It fills the same slot the rewind used (plan.trans seconds), so every caption,
   name tag and music time stays where it was. Instead of rewinding, the picture goes from the teaser's footage straight on (what the camera shows
   right after the teaser ends) to the clip's footage just BEFORE it starts, through an ffmpeg xfade; the sound is only a short whoosh.
   `transitionJob` returns the pieces of one ffmpeg call: the two input windows (session times) and the filter graph. */

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v))
const even = (n: number) => Math.round(n / 2) * 2

/** One steady 9:16 crop that continues a piece's framing over a new stretch [a, b] (a split-screen piece continues on its top face). */
function carry(p: Piece, a: number, b: number): Piece {
  const c = p.crops[0], k = c.keys[c.keys.length - 1] ?? c.keys[0]
  if (!p.split) return { a, b, split: false, crops: [{ w: c.w, h: c.h, keys: [{ t: 0, x: k.x, y: k.y }] }] }
  const w = 608, h = Math.min(SRC_H, even(w * 16 / 9))
  return { a, b, split: false, crops: [{ w, h, keys: [{ t: 0, x: Math.round(clamp(k.x + c.w / 2 - w / 2, 0, SRC_W - w)), y: 0 }] }] }
}

export function transitionJob(plan: ShortPlan, fmt: '9x16' | '16x9') {
  const t = SHORT_TRANSITIONS.find(x => x.id === plan.transition)
  if (!t) throw new Error('No transition effect on this plan')
  const X = plan.trans, vert = fmt === '9x16'
  const outA = fr(plan.teaser.a + plan.dur.teaser), inA = fr(Math.max(0, plan.ranges[0].a - X))
  const outP = carry(plan.teaser.pieces[plan.teaser.pieces.length - 1], outA, outA + X)
  const inP = carry(plan.ranges[0].pieces[0], inA, inA + X)
  const pic = (lbl: string, out: string, p: Piece, tag: string) => vert ? vertChain([p], p.a, lbl, out, tag) : wideChain(lbl, out)
  const graph =
    `${pic('0:v', 'xo', outP, 'xo')};${pic('1:v', 'xi', inP, 'xi')};` +
    `[xo]settb=1/${FPS},fps=${FPS}[xo2];[xi]settb=1/${FPS},fps=${FPS}[xi2];[xo2][xi2]xfade=transition=${t.xfade}:duration=${X.toFixed(3)}:offset=0,format=yuv420p[vout];` +
    `[2:a]aformat=channel_layouts=stereo,bandpass=f=${t.hz}:width_type=q:w=0.7,volume='1.3*sin(PI*t/${X})':eval=frame,afade=t=in:d=0.03,afade=t=out:st=${(X - 0.06).toFixed(2)}:d=0.06[aout]`
  return { outStart: outA, inStart: inA, len: X, graph, whooshSrc: 'anoisesrc=c=pink:r=48000:a=0.6' }
}
