import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { GoogleGenerativeAI } from '@google/generative-ai'
import { GEMINI_FLASH_MODEL } from '@/app/lib/ai/models'
import type { Crop, Piece, ShortsConfig, Word } from '@/app/lib/session-videos/shorts-logic'
import { ffmpegProcess } from './ffmpeg-utils'

/* The vertical (9:16) picture of a short follows the faces. Camera cuts (scene detection) split a stretch into shots; a few frames per shot go to
   Gemini Flash with the speakers' photos, which returns every on-stage head + who it is. Then, per shot:
   - split screen (two faces stacked, captions in the seam) only when the template allows it, the shot shows 2+ people, lasts at least
     split_min_shot seconds, AND there is a reason: a handover between speakers during the shot, or a wide shot of at least split_long_wide s;
     the two halves show the people in the exchange, left-to-right on stage = top-to-bottom;
   - otherwise a close 9:16 crop on whoever is talking (re-aimed when the speaker changes inside the shot), the biggest face if they aren't in shot. */

export const FPS = 25
export const fr = (t: number) => Math.round(t * FPS) / FPS
export const SRC_W = 1920, SRC_H = 1080
export type Box = { name: string; box: [number, number, number, number] }   // ymin, xmin, ymax, xmax on 0–1000
export type Photo = { name: string; data: string; mime: string }
export type LayoutCtx = {
  src: string                                  // the cleaned session (URL or file)
  words: Word[]; speakerAt: (i: number) => string
  photos: Photo[]; cfg: ShortsConfig; scratch: string
  faces: Map<string, Box[]>                    // cache by time
  log: (m: string) => unknown
}
export const inputArgs = (src: string) => (/^https?:/.test(src) ? ['-reconnect', '1', '-reconnect_streamed', '1', '-reconnect_delay_max', '5'] : [])

export async function cutsIn(src: string, p0: number, p1: number): Promise<number[]> {
  const r = await ffmpegProcess(['-hide_banner', '-nostats', ...inputArgs(src), '-ss', p0.toFixed(3), '-t', (p1 - p0).toFixed(3), '-i', src, '-an', '-vf', `scale=320:-2,select='gt(scene,0.28)',showinfo`, '-f', 'null', '-'], { keepStderr: 'all' })
  return [...r.err.matchAll(/pts_time:([\d.]+)/g)].map(m => p0 + Number(m[1])).filter(t => t > p0 + 0.3 && t < p1 - 0.3)
}

async function facesAt(ctx: LayoutCtx, times: number[]): Promise<void> {
  const todo = [...new Set(times.map(t => t.toFixed(2)))].filter(k => !ctx.faces.has(k)).map(Number); if (!todo.length) return
  const model = new GoogleGenerativeAI(process.env.GEMINI_API_KEY!).getGenerativeModel({ model: GEMINI_FLASH_MODEL, generationConfig: { temperature: 0.1, responseMimeType: 'application/json' } })
  for (let k = 0; k < todo.length; k += 12) {
    const batch = todo.slice(k, k + 12)
    const parts: Array<{ text: string } | { inlineData: { data: string; mimeType: string } }> = [{ text: 'Reference photos of the people on stage:' }]
    for (const p of ctx.photos) { parts.push({ text: p.name }); parts.push({ inlineData: { data: p.data, mimeType: p.mime } }) }
    parts.push({ text: `Now ${batch.length} frames from the session video, numbered 0–${batch.length - 1}. For EACH frame list every person physically on stage whose head is visible (NOT faces shown on screens/monitors/LED walls behind them, NOT audience members' backs). For each give box_2d = [ymin, xmin, ymax, xmax] on a 0–1000 scale tightly around the HEAD (hair to chin), and name = the matching reference name, or "unknown". Reply ONLY JSON {"frames":[{"frame":0,"faces":[{"name":"...","box_2d":[0,0,0,0]}]}]}` })
    for (const [i, t] of batch.entries()) {
      const f = join(ctx.scratch, `face_${t.toFixed(2)}.jpg`)
      await ffmpegProcess(['-y', '-v', 'error', ...inputArgs(ctx.src), '-ss', t.toFixed(2), '-i', ctx.src, '-frames:v', '1', '-vf', 'scale=960:-2', '-q:v', '4', f])
      parts.push({ text: `Frame ${i}` }); parts.push({ inlineData: { data: readFileSync(f).toString('base64'), mimeType: 'image/jpeg' } })
    }
    let res: { frames: Array<{ frame: number; faces: Array<{ name: string; box_2d: number[] }> }> } = { frames: [] }
    for (let tries = 0; tries < 3; tries++) {
      try { res = JSON.parse((await model.generateContent(parts)).response.text()); break } catch (e) { await ctx.log(`Face check retry: ${(e as Error).message.slice(0, 100)}`) }
    }
    for (const [i, t] of batch.entries()) ctx.faces.set(t.toFixed(2), (res.frames.find(f => f.frame === i)?.faces ?? [])
      .filter(f => f.box_2d?.length === 4 && f.box_2d[2] > f.box_2d[0] && f.box_2d[3] > f.box_2d[1]).map(f => ({ name: String(f.name ?? ''), box: f.box_2d as Box['box'] })))
  }
}

const even = (n: number) => Math.round(n / 2) * 2
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v))
/** Crop window of aspect `ar` around a head: head height × zoom, head centred horizontally, eyes at `eyeAt` of the height. */
export function around(b: Box, ar: number, zoom: number, minH: number, eyeAt: number) {
  const [y0, x0, y1, x1] = b.box.map(v => v / 1000), hh = (y1 - y0) * SRC_H
  let h = clamp(hh * zoom, minH, SRC_H), w = h * ar; if (w > SRC_W) { w = SRC_W; h = w / ar }
  const cx = (x0 + x1) / 2 * SRC_W, cy = (y0 + y1) / 2 * SRC_H
  return { w: even(w), h: even(h), x: Math.round(clamp(cx - w / 2, 0, SRC_W - w)), y: Math.round(clamp(cy - h * eyeAt, 0, SRC_H - h)) }
}
const bigFirst = (fs: Box[]) => fs.slice().sort((x, y) => (y.box[2] - y.box[0]) - (x.box[2] - x.box[0]))
const wordAt = (ctx: LayoutCtx, t: number) => { const i = ctx.words.findIndex(w => w.a >= t - 0.1); return i < 0 ? ctx.words.length - 1 : i }

export async function layoutRange(ctx: LayoutCtx, p0: number, p1: number): Promise<Piece[]> {
  const cb = [p0, ...(await cutsIn(ctx.src, p0, p1)), p1], shots: Array<[number, number]> = []
  for (let i = 0; i < cb.length - 1; i++) { const a = fr(cb[i]), b = fr(cb[i + 1]); if (b - a < 0.8 && shots.length) shots[shots.length - 1][1] = b; else if (b > a) shots.push([a, b]) }
  if (!shots.length) shots.push([fr(p0), fr(p1)])
  const changes: number[] = []
  for (let i = 1; i < ctx.words.length; i++) if (ctx.words[i].a > p0 && ctx.words[i].a < p1 && ctx.speakerAt(i) !== ctx.speakerAt(i - 1)) changes.push((ctx.words[i - 1].b + ctx.words[i].a) / 2)
  const samples = shots.map(([a, b]) => b - a <= 5 ? [(a + b) / 2] : Array.from({ length: Math.ceil((b - a - 2) / 3) + 1 }, (_, k) => Math.min(b - 1, a + 1 + k * 3)))
  await facesAt(ctx, samples.flat())
  const out: Piece[] = []
  shots.forEach(([a, b], si) => {
    const fs = samples[si].map(t => ({ t, faces: ctx.faces.get(t.toFixed(2)) ?? [] }))
    const multi = fs.filter(f => f.faces.length >= 2).length * 2 > fs.length
    const seen = [...new Set(fs.flatMap(f => f.faces.map(x => x.name)).filter(Boolean))]   // everyone in the camera's picture during this shot
    const exch = changes.some(t => t > a - 1.5 && t < b + 1.5)
    if (ctx.cfg.split_enabled && multi && b - a >= ctx.cfg.split_min_shot && (exch || b - a >= ctx.cfg.split_long_wide)) {
      const involved = new Set<string>()
      for (let i = wordAt(ctx, a - 3); i < ctx.words.length && ctx.words[i].a < b; i++) involved.add(ctx.speakerAt(i).toLowerCase())
      const faces = fs.find(f => f.faces.length >= 2)!.faces
      const named = faces.filter(f => involved.has(f.name.toLowerCase()))
      const pair = [...named, ...bigFirst(faces).filter(f => !named.includes(f))].slice(0, 2).sort((x, y) => x.box[1] - y.box[1])
      out.push({ a, b, split: true, who: pair.map(f => f.name), seen, crops: pair.map(face => { const c = around(face, 1080 / 960, 2.5, 240, 0.42); return { w: c.w, h: c.h, keys: [{ t: 0, x: c.x, y: c.y }] } }) })
      return
    }
    const sub = [a, ...changes.filter(t => t > a + 0.8 && t < b - 0.8), b]
    for (let k = 0; k < sub.length - 1; k++) {
      const sa = fr(sub[k]), sb = fr(sub[k + 1])
      const active = ctx.speakerAt(wordAt(ctx, sa)).toLowerCase()
      const own = fs.filter(f => f.t >= sa && f.t < sb), use = own.length ? own : fs
      const keys: Array<{ t: number; x: number; y: number }> = []; const sizes: Array<{ w: number; h: number }> = []; const shown: string[] = []
      for (const f of use) {
        const pick = f.faces.find(x => x.name.toLowerCase() === active) ?? bigFirst(f.faces)[0]
        if (!pick) continue
        shown.push(pick.name)
        // head-and-shoulders: 4.2 × the head, never tighter than 540 px of the 1080 source (a wide shot is zoomed in, like Opus; a close-up camera barely)
        const c = around(pick, 9 / 16, 4.2, 540, 0.36); sizes.push({ w: c.w, h: c.h }); keys.push({ t: Math.max(0, f.t - sa), x: c.x + c.w / 2, y: c.y + c.h * 0.36 })
      }
      // one window size per piece: the median (a single oversized detection must not widen the whole shot)
      const mid = sizes.slice().sort((p, q) => p.h - q.h)[Math.floor(sizes.length / 2)]
      const w = mid?.w ?? 0, h = mid?.h ?? 0
      // who the picture shows in this stretch: the face the crop follows most often
      const counts = new Map<string, number>(); for (const n of shown) counts.set(n, (counts.get(n) ?? 0) + 1)
      const who = [...counts.entries()].sort((p, q) => q[1] - p[1])[0]?.[0]
      if (!keys.length) { const prev = out[out.length - 1]; out.push({ a: sa, b: sb, split: false, crops: prev && !prev.split ? prev.crops : [{ w: 608, h: 1080, keys: [{ t: 0, x: 656, y: 0 }] }], ...(prev && !prev.split && prev.who ? { who: prev.who } : {}), seen }); continue }
      if (!own.length) keys.splice(1)
      out.push({ a: sa, b: sb, split: false, ...(who ? { who: [who] } : {}), seen, crops: [{ w, h, keys: keys.map(q => ({ t: q.t, x: Math.round(clamp(q.x - w / 2, 0, SRC_W - w)), y: Math.round(clamp(q.y - h * 0.36, 0, SRC_H - h)) })) }] })
    }
  })
  return out
}

// ── ffmpeg filter pieces for the vertical picture ─────────────────────────────
const lerpExpr = (keys: Array<{ t: number; v: number }>) => {
  if (keys.length === 1 || keys.every(k => Math.abs(k.v - keys[0].v) < 24)) return String(Math.round(keys.reduce((s, k) => s + k.v, 0) / keys.length))
  let e = String(keys[keys.length - 1].v)
  for (let i = keys.length - 2; i >= 0; i--) { const k0 = keys[i], k1 = keys[i + 1]; e = `if(lt(t,${k1.t.toFixed(2)}),${k0.v}+(${k1.v - k0.v})*clip((t-${k0.t.toFixed(2)})/${Math.max(0.01, k1.t - k0.t).toFixed(2)},0,1),${e})` }
  return e
}
const cropF = (c: Crop) => `crop=${c.w}:${c.h}:x='${lerpExpr(c.keys.map(k => ({ t: k.t, v: k.x })))}':y='${lerpExpr(c.keys.map(k => ({ t: k.t, v: k.y })))}'`
/** One input stream (label `inLbl`, starting at session time p0) → 1080×1920 following the pieces. */
export function vertChain(pieces: Piece[], p0: number, inLbl: string, out: string, tag: string) {
  let g = `[${inLbl}]fps=${FPS},split=${pieces.length}${pieces.map((_, i) => `[${tag}s${i}]`).join('')}`
  pieces.forEach((p, i) => {
    g += `;[${tag}s${i}]trim=start=${Math.max(0, p.a - p0).toFixed(3)}:end=${(p.b - p0).toFixed(3)},setpts=PTS-STARTPTS,`
    g += p.split
      ? `split[${tag}u${i}][${tag}d${i}];[${tag}u${i}]${cropF(p.crops[0])},scale=1080:960:flags=lanczos[${tag}uu${i}];[${tag}d${i}]${cropF(p.crops[1] ?? p.crops[0])},scale=1080:960:flags=lanczos[${tag}dd${i}];[${tag}uu${i}][${tag}dd${i}]vstack,setsar=1[${tag}p${i}]`
      : `${cropF(p.crops[0])},scale=1080:1920:flags=lanczos,setsar=1[${tag}p${i}]`
  })
  return g + `;${pieces.map((_, i) => `[${tag}p${i}]`).join('')}concat=n=${pieces.length}:v=1:a=0[${out}]`
}
export const wideChain = (inLbl: string, out: string) => `[${inLbl}]fps=${FPS},scale=1920:1080,setsar=1[${out}]`
