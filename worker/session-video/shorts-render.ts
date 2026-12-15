import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import sharp, { type OverlayOptions } from 'sharp'
import { GoogleGenerativeAI } from '@google/generative-ai'
import { GEMINI_FLASH_MODEL } from '@/app/lib/ai/models'
import { supabaseAdmin } from '@/app/lib/supabase'
import { downloadToFile, presignGet, uploadFile, videoPrefix } from '@/app/lib/session-videos/storage'
import { assertShortNotCancelled, logShortJob, type ShortJob } from '@/app/lib/session-videos/short-jobs'
import { captionTimeline, isSplitAt, mergeShortsConfig, norm, type CapLine, type ShortPlan, type ShortsConfig } from '@/app/lib/session-videos/shorts-logic'
import { ffmpegProcess } from './ffmpeg-utils'
import { FPS, fr, inputArgs, vertChain, wideChain } from './shorts-layout'
import { speakerPhotos } from './identify'
import { transitionJob } from './shorts-transition'

/* Renders one short (short_jobs 'render') and burns captions onto it (short_jobs 'export').
   render → per format (9:16, 16:9): TEASER (hook title, steady low music) → REWIND (reversed, sped-up picture + tape sound, flash) → MAIN (one
   or more parts of the session joined, name tags, watermark pops) → an HD MASTER WITHOUT CAPTIONS + a low-res preview (the browser draws the
   captions over it live, so caption edits show instantly) + covers.
   export → the current captions burned onto the stored master: one quick pass, nothing else is redone. */

type Fmt = '9x16' | '16x9'
const FONT = `font-family="Inter, Helvetica Neue, Helvetica, Arial, DejaVu Sans, sans-serif"`
const ENC = ['-c:v', 'libx264', '-preset', 'medium', '-crf', '20', '-pix_fmt', 'yuv420p', '-r', String(FPS), '-c:a', 'aac', '-b:a', '192k', '-ar', '48000', '-ac', '2']
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
const ff = (a: string[]) => ffmpegProcess(['-y', '-v', 'error', ...a])
const svg = (w: number, h: number, body: string) => Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${Math.round(w)}" height="${Math.round(h)}">${body}</svg>`)
const dims = (f: Fmt) => (f === '9x16' ? { W: 1080, H: 1920, vert: true } : { W: 1920, H: 1080, vert: false })
export const shortKey = (eventId: string, videoId: string, shortId: string, name: string) => `${videoPrefix(eventId, videoId)}shorts/${shortId}/${name}`

function wrap(text: string, max: number): string[] {
  const out: string[] = []; let line = ''
  for (const w of text.split(/\s+/)) { if ((line + ' ' + w).trim().length > max && line) { out.push(line); line = w } else line = (line + ' ' + w).trim() }
  if (line) out.push(line); return out
}
const hi = (line: string, key: Set<string>, accent: string) => line.split(' ').map(w => `<tspan fill="${key.has(norm(w)) ? accent : '#ffffff'}">${esc(w)}</tspan>`).join(' ')

async function hookPng(file: string, w: number, text: string, keyword: string, size: number, maxChars: number, c: ShortsConfig) {
  const key = new Set(keyword.split(/\s+/).map(norm).filter(Boolean)), lines = wrap(text, maxChars), lh = size * 1.18, pad = size * 0.55
  const h = Math.round(lines.length * lh + pad * 2), bw = w * 0.9
  await sharp(svg(w, h, `<rect x="${(w - bw) / 2}" y="0" width="${bw}" height="${h}" rx="${size * 0.35}" fill="${c.panel}" fill-opacity="0.9"/>` +
    lines.map((l, i) => `<text x="${w / 2}" y="${pad + size * 0.86 + i * lh}" text-anchor="middle" ${FONT} font-weight="800" font-size="${size}">${hi(l, key, c.accent)}</text>`).join(''))).png().toFile(file)
  return h
}
async function namePng(file: string, name: string, role: string, size: number, c: ShortsConfig) {
  const w = Math.round(Math.max(name.length * size * 0.62, role.length * size * 0.5) + size * 1.7), h = Math.round(size * 2.6)
  await sharp(svg(w, h, `<rect width="${w}" height="${h}" rx="${size * 0.25}" fill="${c.panel}" fill-opacity="0.92"/><rect width="${size * 0.3}" height="${h}" fill="${c.tag_bar}"/>` +
    `<text x="${size * 0.85}" y="${size * 1.15}" ${FONT} font-weight="800" font-size="${size}" fill="${c.tag_name}">${esc(name)}</text>` +
    `<text x="${size * 0.85}" y="${size * 2.08}" ${FONT} font-weight="500" font-size="${size * 0.78}" fill="${c.tag_role}">${esc(role.slice(0, 70))}</text>`)).png().toFile(file)
  return { w, h }
}
async function rewindPng(file: string, s: number) {
  const tri = (x: number) => `<polygon points="${x + s * 0.5},0 ${x + s * 0.5},${s} ${x},${s / 2}" fill="#ffffff" fill-opacity="0.85"/>`
  await sharp(svg(s * 1.1, s, tri(0) + tri(s * 0.55))).png().toFile(file)
}
/** The logo overlay's animation frames: scale in with a little overshoot + fade (0.48 s), the logo at rest, and a scale-down + fade out
    (0.48 s), all with a soft shadow, on a canvas a bit larger than the logo (so the overshoot and shadow fit). `lw` = logo width in px. */
const ANIM_N = 12   // frames each way at 25 fps
export async function logoFrames(mark: string, dir: string, lw: number): Promise<{ dir: string; cw: number; ch: number; lw: number; lh: number }> {
  mkdirSync(dir, { recursive: true })
  const meta = await sharp(mark).metadata(), lh = Math.max(2, Math.round(lw * meta.height! / meta.width!))
  const cw = Math.round(lw * 1.3) + 16, ch = Math.round(lh * 1.3) + 24
  const back = (p: number) => 1 + 2.2 * Math.pow(p - 1, 3) + 1.2 * Math.pow(p - 1, 2)
  const frame = async (file: string, scale: number, alpha: number) => {
    const w = Math.max(2, Math.round(lw * scale)), lg = await sharp(mark).resize({ width: w }).png().toBuffer(), m = await sharp(lg).metadata()
    const shadow = await sharp(lg).ensureAlpha().linear([0, 0, 0, 0.55], [0, 0, 0, 0]).blur(Math.max(2, lw / 30)).png().toBuffer()
    const x = Math.round((cw - w) / 2), y = Math.round((ch - m.height!) / 2)
    await sharp({ create: { width: cw, height: ch, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } })
      .composite([{ input: shadow, left: x + 2, top: y + 4 }, { input: lg, left: x, top: y },
        { input: { create: { width: cw, height: ch, channels: 4, background: { r: 0, g: 0, b: 0, alpha: Math.max(0, Math.min(1, alpha)) } } }, blend: 'dest-in' }])
      .png().toFile(file)
  }
  for (let i = 0; i < ANIM_N; i++) {
    const p = (i + 1) / ANIM_N
    await frame(join(dir, `in_${i}.png`), 0.55 + 0.45 * back(p), Math.min(1, p * 1.8))
    await frame(join(dir, `out_${i}.png`), 1 - 0.2 * p, 1 - p)
  }
  await frame(join(dir, 'rest.png'), 1, 1)
  await sharp({ create: { width: cw, height: ch, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } }).png().toFile(join(dir, 'blank.png'))
  return { dir, cw, ch, lw, lh }
}
/** One overlay stream for the whole main clip: nothing until `tin`, animate in, stay, animate out so it is gone at `tout` (or stay to the end). */
export function logoTrack(lg: { dir: string }, md: number, tin: number, tout: number | null): string {
  const f = 1 / FPS, e: Array<[string, number]> = []
  const blank = join(lg.dir, 'blank.png'), rest = join(lg.dir, 'rest.png')
  e.push([blank, tin])
  for (let i = 0; i < ANIM_N; i++) e.push([join(lg.dir, `in_${i}.png`), f])
  const holdEnd = tout === null ? md : tout - ANIM_N * f
  e.push([rest, Math.max(f, holdEnd - tin - ANIM_N * f)])
  if (tout !== null) { for (let i = 0; i < ANIM_N; i++) e.push([join(lg.dir, `out_${i}.png`), f]); e.push([blank, Math.max(f, md - tout)]) }
  const list = join(lg.dir, 'track.txt')
  writeFileSync(list, 'ffconcat version 1.0\n' + e.map(([file, d]) => `file '${file}'\nduration ${d.toFixed(3)}`).join('\n') + `\nfile '${blank}'\n`)
  return list
}

async function fetchTo(url: string, file: string) {
  const r = await fetch(url); if (!r.ok) throw new Error(`Could not download ${url.split('/').pop()} (${r.status})`)
  writeFileSync(file, Buffer.from(await r.arrayBuffer()))
}
async function loadShort(id: string) {
  const { data: s } = await supabaseAdmin.from('session_video_shorts').select('*').eq('id', id).maybeSingle()
  if (!s) throw new Error('This short no longer exists.')
  const { data: v } = await supabaseAdmin.from('session_videos').select('id, event_id, enhance_prep').eq('id', s.session_video_id).single()
  const { data: st } = await supabaseAdmin.from('event_thumbnail_settings').select('shorts_config').eq('event_id', s.event_id).maybeSingle()
  return { s, v: v!, cfg: mergeShortsConfig(st?.shorts_config), plan: s.plan as ShortPlan }
}

// ── render ────────────────────────────────────────────────────────────────────
export async function runShortRender(job: ShortJob): Promise<void> {
  const log = async (m: string) => { await logShortJob(job.id, m); await assertShortNotCancelled(job.id) }
  const { s, v, cfg, plan } = await loadShort(job.short_id)
  const cleanPath = (v.enhance_prep as { clean_path?: string | null } | null)?.clean_path
  if (!cleanPath) throw new Error('The cleaned video is missing.')
  await supabaseAdmin.from('session_video_shorts').update({ status: 'rendering', error: null, updated_at: new Date().toISOString() }).eq('id', s.id)
  const src = await presignGet(cleanPath, 6 * 3600)
  const dir = mkdtempSync(join(tmpdir(), 'short-'))
  const key = (name: string) => shortKey(s.event_id as string, v.id as string, s.id as string, name)
  try {
    const music = cfg.music_url ? join(dir, 'music' + (cfg.music_url.match(/\.\w+$/)?.[0] ?? '.mp3')) : null
    if (music) await fetchTo(cfg.music_url!, music)
    const mark = cfg.mark_url ? join(dir, 'mark.png') : null
    if (mark) await fetchTo(cfg.mark_url!, mark)
    const files: Record<string, string | number> = {}
    const { teaser: td, main: md, total } = plan.dur, X = plan.trans

    for (const f of ['9x16', '16x9'] as Fmt[]) {
      const { W, H, vert } = dims(f)
      await log(`Rendering ${f}`)
      // TEASER
      const hookH = await hookPng(join(dir, `hook_${f}.png`), W, plan.hook, plan.keyword, vert ? 64 : 58, vert ? 24 : 44, cfg)
      const teaser = join(dir, `p1_${f}.mp4`)
      const tPic = vert ? vertChain(plan.teaser.pieces, plan.teaser.a, '0:v', 'v0', 't') : wideChain('0:v', 'v0')
      await ff([...inputArgs(src), '-ss', plan.teaser.a.toFixed(3), '-t', td.toFixed(3), '-i', src, '-loop', '1', '-t', td.toFixed(3), '-i', join(dir, `hook_${f}.png`),
        '-filter_complex', `${tPic};[1:v]format=rgba,fade=t=in:st=0:d=0.2:alpha=1[hk];[v0][hk]overlay=0:${vert ? 110 : 56},format=yuv420p[vout];` +
          `[0:a]aresample=48000,aformat=channel_layouts=stereo,afade=t=in:d=0.04,afade=t=out:st=${(td - 0.06).toFixed(3)}:d=0.06[aout]`,
        '-map', '[vout]', '-map', '[aout]', '-t', td.toFixed(3), ...ENC, teaser])
      void hookH

      // TRANSITION — the chosen effect (12 Dec 2026), or the old REWIND for shorts made before the choice existed
      const trans = join(dir, `p2_${f}.mp4`)
      if (plan.transition) {
        const tj = transitionJob(plan, f)
        await ff([...inputArgs(src), '-ss', tj.outStart.toFixed(3), '-t', tj.len.toFixed(3), '-i', src, ...inputArgs(src), '-ss', tj.inStart.toFixed(3), '-t', tj.len.toFixed(3), '-i', src,
          '-f', 'lavfi', '-t', String(X), '-i', tj.whooshSrc, '-filter_complex', tj.graph, '-map', '[vout]', '-map', '[aout]', '-t', String(X), ...ENC, trans])
      } else {
      const rs = plan.rewind.a, rl = fr(Math.min(14, plan.rewind.b - rs)), speed = rl / X
      await rewindPng(join(dir, 'rewind.png'), vert ? 150 : 120)
      const cw = plan.rewind.cropW ?? 608, ch = Math.min(1080, Math.round(cw * 16 / 9 / 2) * 2), cx = plan.rewind.cropX ?? 656
      const small = vert ? `crop=${cw}:${ch}:${cx}:0,scale=360:640` : 'scale=640:-2'
      await ff([...inputArgs(src), '-ss', rs.toFixed(3), '-t', rl.toFixed(3), '-i', src, '-i', join(dir, 'rewind.png'), '-f', 'lavfi', '-t', String(X), '-i', 'anoisesrc=c=pink:r=48000:a=0.5',
        '-filter_complex', `[0:v]fps=${FPS},${small},reverse,setpts=PTS/${speed.toFixed(4)},fps=${FPS},trim=duration=${X},setpts=PTS-STARTPTS,scale=${W}:${H},setsar=1[r0];` +
          `[r0]rgbashift=rh=-14:bh=14,noise=alls=22:allf=t,eq=saturation=0.6:contrast=1.15,gblur=sigma=1.5[r1];[1:v]format=rgba[rw];[r1][rw]overlay=(W-w)/2:(H-h)/2,fade=t=out:st=${(X - 0.14).toFixed(2)}:d=0.14:color=white,format=yuv420p[vout];` +
          `[0:a]aresample=48000,aformat=channel_layouts=stereo,areverse,asetrate=192000,aresample=48000,atempo=${Math.max(0.5, Math.min(100, speed / 4)).toFixed(3)},highpass=f=400,volume=0.35,atrim=0:${X},apad=whole_dur=${X}[sq];` +
          `[2:a]aformat=channel_layouts=stereo,bandpass=f=1600:width_type=q:w=0.7,volume='1.6*sin(PI*t/${X})':eval=frame[wh];[sq][wh]amix=inputs=2:normalize=0,afade=t=in:d=0.04,afade=t=out:st=${(X - 0.1).toFixed(2)}:d=0.1[aout]`,
        '-map', '[vout]', '-map', '[aout]', '-t', String(X), ...ENC, trans])
      }

      // MAIN — every part of the session as its own input, joined; then name tags and watermark pops on the joined timeline
      const ins: string[] = []; let fc = ''
      plan.ranges.forEach((r, i) => {
        const d = fr(r.b - r.a)
        ins.push(...inputArgs(src), '-ss', r.a.toFixed(3), '-t', d.toFixed(3), '-i', src)
        fc += (vert ? vertChain(r.pieces, r.a, `${i}:v`, `rv${i}`, `r${i}`) : wideChain(`${i}:v`, `rv${i}`)) + ';'
        fc += `[${i}:a]aresample=48000,aformat=channel_layouts=stereo,atrim=0:${d.toFixed(3)},asetpts=PTS-STARTPTS,afade=t=in:d=0.03,afade=t=out:st=${Math.max(0, d - 0.04).toFixed(3)}:d=0.04[ra${i}];`
      })
      fc += `${plan.ranges.map((_, i) => `[rv${i}][ra${i}]`).join('')}concat=n=${plan.ranges.length}:v=1:a=1[mv][ma];${plan.transition ? '[mv]null[v1]' : '[mv]fade=t=in:st=0:d=0.18:color=white[v1]'}`
      let cur = 'v1', idx = plan.ranges.length
      const tagsOff = new Set((plan.tags_off ?? []).map(n => n.toLowerCase()))
      for (const [k, tg] of (vert ? plan.tags : (plan.tags_wide ?? plan.tags)).filter(x => !tagsOff.has(x.name.toLowerCase())).entries()) {
        const nf = join(dir, `name_${f}_${k}.png`); await namePng(nf, tg.name, tg.role, vert ? 44 : 40, cfg)
        const t1 = Math.min(md - 0.3, tg.t + Math.min(cfg.tag_secs, tg.dur ?? cfg.tag_secs))
        ins.push('-loop', '1', '-t', md.toFixed(3), '-i', nf)
        fc += `;[${idx}:v]format=rgba,fade=t=in:st=${tg.t.toFixed(2)}:d=0.3:alpha=1,fade=t=out:st=${(t1 - 0.3).toFixed(2)}:d=0.3:alpha=1[nm${k}];[${cur}][nm${k}]overlay=${vert ? 40 : 80}:${vert ? 1560 : H - 330}:enable='between(t,${tg.t.toFixed(2)},${t1.toFixed(2)})'[nt${k}]`
        cur = `nt${k}`; idx++
      }
      if (mark) {
        // the logo: where and how big the template says (per format); animates in after mark_in s, out mark_out s before the end
        const pos = cfg.mark_pos[f], lg = await logoFrames(mark, join(dir, `logo_${f}`), Math.round(pos.w * W))
        const tin = Math.min(Math.max(0.2, md - 2), cfg.mark_in), tout = cfg.mark_out > 0 && md - cfg.mark_out > tin + 2 ? md - cfg.mark_out : null
        ins.push('-f', 'concat', '-safe', '0', '-i', logoTrack(lg, md, tin, tout))
        const lx = Math.round(pos.x * W - (lg.cw - lg.lw) / 2), ly = Math.round(pos.y * H - (lg.ch - lg.lh) / 2)
        fc += `;[${idx}:v]format=rgba[lgo];[${cur}][lgo]overlay=${lx}:${ly}:eof_action=pass[wlg]`; cur = 'wlg'; idx++
      }
      fc += `;[${cur}]format=yuv420p[vout];[ma]afade=t=out:st=${(md - 0.06).toFixed(3)}:d=0.06[aout]`
      const main = join(dir, `p3_${f}.mp4`)
      await ff([...ins, '-filter_complex', fc, '-map', '[vout]', '-map', '[aout]', '-t', md.toFixed(3), ...ENC, main])

      // JOIN + MUSIC (one steady low level under the teaser and rewind, then a smooth fade) → master; low-res preview from it
      // Picture: the three parts joined by the concat demuxer (copied, no re-encode). Sound: each part as its own input, joined by the concat
      // FILTER — ffmpeg 5.1 on the worker cannot re-set up the audio filters between demuxer parts ("Cannot select channel layout").
      const list = join(dir, `join_${f}.txt`); writeFileSync(list, [teaser, trans, main].map(x => `file '${x}'`).join('\n'))
      const master = join(dir, `master_${f}.mp4`)
      const norm = (k: number) => `[${k}:a]aresample=48000,aformat=sample_fmts=fltp:sample_rates=48000:channel_layouts=stereo[s${k}]`
      const joinA = `${norm(1)};${norm(2)};${norm(3)};[s1][s2][s3]concat=n=3:v=0:a=1[sp]`
      const tail = `loudnorm=I=-14:TP=-1.5:LRA=11,aresample=48000,aformat=sample_fmts=fltp:sample_rates=48000:channel_layouts=stereo[a]`
      const parts = ['-i', teaser, '-i', trans, '-i', main]
      if (music) {
        const env = `if(lt(t,${(td + X).toFixed(3)}),${cfg.music_level},max(0,${cfg.music_level}*(1-(t-${(td + X).toFixed(3)})/1.8)))`
        await ff(['-f', 'concat', '-safe', '0', '-i', list, ...parts, '-stream_loop', '-1', '-i', music, '-filter_complex',
          `${joinA};[4:a]aresample=48000,aformat=sample_fmts=fltp:sample_rates=48000:channel_layouts=stereo,atrim=0:${total.toFixed(3)},asetpts=PTS-STARTPTS,afade=t=in:d=0.3,volume='${env}':eval=frame[md];[sp][md]amix=inputs=2:normalize=0:duration=first,${tail}`,
          '-map', '0:v', '-map', '[a]', '-c:v', 'copy', '-c:a', 'aac', '-b:a', '192k', '-ac', '2', '-movflags', '+faststart', master])
      } else {
        await ff(['-f', 'concat', '-safe', '0', '-i', list, ...parts, '-filter_complex', `${joinA};[sp]${tail}`,
          '-map', '0:v', '-map', '[a]', '-c:v', 'copy', '-c:a', 'aac', '-b:a', '192k', '-ac', '2', '-movflags', '+faststart', master])
      }
      const preview = join(dir, `preview_${f}.mp4`)
      await ff(['-i', master, '-vf', vert ? 'scale=540:960' : 'scale=960:540', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '30', '-c:a', 'aac', '-b:a', '96k', '-movflags', '+faststart', preview])
      await uploadFile(key(`master_${f}.mp4`), master, 'video/mp4'); files[`master_${f}`] = key(`master_${f}.mp4`)
      await uploadFile(key(`preview_${f}.mp4`), preview, 'video/mp4'); files[`preview_${f}`] = key(`preview_${f}.mp4`)
    }

    await log('Making the covers')
    try {
      const pick = await pickCoverFrame(src, plan, s.speaker_id as string | null, dir)
      await uploadFile(key('cover_src.jpg'), pick.file, 'image/jpeg'); files.cover_src = key('cover_src.jpg'); files.cover_face_x = pick.face_x
      const covers = await composeCovers(pick.file, pick.face_x, (s.cover_title as string | null) ?? plan.hook, (s.cover_keyword as string | null) ?? plan.keyword, s.speaker_id as string | null, cfg, dir)
      for (const [f, file] of Object.entries(covers)) { await uploadFile(key(`cover_${f}_v1.jpg`), file, 'image/jpeg'); files[`cover_${f}`] = key(`cover_${f}_v1.jpg`) }
      files.cover_v = 1
    } catch (e) { await log(`Covers failed (the short is fine): ${(e as Error).message}`) }
    // a fresh render invalidates any earlier HD exports
    await supabaseAdmin.from('session_video_shorts').update({ files, status: 'ready', error: null, updated_at: new Date().toISOString() }).eq('id', s.id)
  } finally { rmSync(dir, { recursive: true, force: true }) }
}

// ── covers ────────────────────────────────────────────────────────────────────
/** The cover frame: 12 candidates from the clip, Gemini picks the best one of the speaker and where their face is. Kept, so a cover text
    change only redraws the text (runShortCover). */
async function pickCoverFrame(src: string, plan: ShortPlan, speakerId: string | null, dir: string): Promise<{ file: string; face_x: number }> {
  const r0 = plan.ranges[0], last = plan.ranges[plan.ranges.length - 1]
  const a = r0.a, b = last.b, n = 12, times = Array.from({ length: n }, (_, i) => a + 1 + (b - a - 2) * i / (n - 1))
  const frames: Buffer[] = []
  for (const [i, t] of times.entries()) { const f = join(dir, `cand_${i}.jpg`); await ff([...inputArgs(src), '-ss', t.toFixed(2), '-i', src, '-frames:v', '1', '-vf', 'scale=960:-2', '-q:v', '3', f]); frames.push(readFileSync(f)) }
  const { data: sp } = speakerId ? await supabaseAdmin.from('event_speakers').select('name, public_name').eq('id', speakerId).maybeSingle() : { data: null }
  const name = ((sp?.public_name as string | null) || (sp?.name as string | null) || '').trim()
  const ref = speakerId ? (await speakerPhotos([speakerId]))[0] : undefined
  const model = new GoogleGenerativeAI(process.env.GEMINI_API_KEY!).getGenerativeModel({ model: GEMINI_FLASH_MODEL, generationConfig: { temperature: 0.2, responseMimeType: 'application/json' } })
  const parts: Array<{ text: string } | { inlineData: { data: string; mimeType: string } }> = [{ text: `Pick the best frame for a social media cover of ${name || 'the speaker'}${ref ? ' (reference photo first)' : ''}. Best = that person clearly visible and sharp, eyes open, not mid-word (mouth closed or a slight smile), facing the camera or the audience, nobody blocking them. Then give the horizontal and vertical centre of THAT person's face in the chosen frame (0–1). Frames follow, numbered 0–${n - 1}. Reply ONLY JSON {"frame":3,"face_x":0.42,"face_y":0.35}` }]
  if (ref) parts.push({ inlineData: { data: ref.data, mimeType: ref.mime } })
  frames.forEach((f, i) => { parts.push({ text: `Frame ${i}` }); parts.push({ inlineData: { data: f.toString('base64'), mimeType: 'image/jpeg' } }) })
  let pick = { frame: Math.floor(n / 2), face_x: 0.5, face_y: 0.4 }
  try { pick = { ...pick, ...JSON.parse((await model.generateContent(parts)).response.text()) } } catch { /* middle frame */ }
  const full = join(dir, 'cover_src.jpg'); await ff([...inputArgs(src), '-ss', times[Math.max(0, Math.min(n - 1, pick.frame))].toFixed(2), '-i', src, '-frames:v', '1', '-q:v', '2', full])
  return { file: full, face_x: Math.max(0, Math.min(1, Number(pick.face_x) || 0.5)) }
}

/** The two covers (9:16, 16:9) from the kept frame: text panel, highlighted keyword, speaker name + role, event logo. */
export async function composeCovers(full: string, faceX: number, text: string, keyword: string, speakerId: string | null, cfg: ShortsConfig, dir: string): Promise<Record<Fmt, string>> {
  const { data: sp } = speakerId ? await supabaseAdmin.from('event_speakers').select('name, public_name, role, company').eq('id', speakerId).maybeSingle() : { data: null }
  const name = ((sp?.public_name as string | null) || (sp?.name as string | null) || '').trim(), role = [sp?.role, sp?.company].filter(Boolean).join(', ')
  const pick = { face_x: faceX }
  const key = new Set(keyword.split(/\s+/).map(norm).filter(Boolean))
  const logoFile = cfg.cover_logo_url ? join(dir, 'cover_logo.png') : null
  if (logoFile) await fetchTo(cfg.cover_logo_url!, logoFile)

  const cw = 608, left = Math.max(0, Math.min(1920 - cw, Math.round(pick.face_x * 1920 - cw / 2)))
  const lines = wrap(text, 15), size = 96, lh = size * 1.12, top = 1920 - 300 - lines.length * lh
  const text9 = svg(1080, 1920, `<defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop offset="0.38" stop-color="${cfg.panel}" stop-opacity="0"/><stop offset="0.72" stop-color="${cfg.panel}" stop-opacity="0.92"/><stop offset="1" stop-color="${cfg.panel}" stop-opacity="1"/></linearGradient></defs><rect width="1080" height="1920" fill="url(#g)"/>` +
    lines.map((l, i) => `<text x="72" y="${top + i * lh}" ${FONT} font-weight="800" font-size="${size}">${hi(l, key, cfg.accent)}</text>`).join('') +
    (name ? `<rect x="72" y="${1920 - 250}" width="10" height="110" fill="${cfg.accent}"/><text x="104" y="${1920 - 200}" ${FONT} font-weight="800" font-size="46" fill="#ffffff">${esc(name)}</text><text x="104" y="${1920 - 150}" ${FONT} font-weight="500" font-size="32" fill="#b9d6da">${esc(role.slice(0, 48))}</text>` : ''))
  const over9: OverlayOptions[] = [{ input: text9 }]
  if (logoFile) {
    // where the template puts it (fractions of the cover), with a soft dark band behind it when it sits in the top part
    const pp = cfg.cover_logo_pos['9x16'], lg = await sharp(logoFile).resize({ width: Math.max(8, Math.round(pp.w * 1080)) }).png().toBuffer()
    if (pp.y < 0.4) over9.push({ input: svg(1080, 420, `<defs><linearGradient id="t" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${cfg.panel}" stop-opacity="0.85"/><stop offset="1" stop-color="${cfg.panel}" stop-opacity="0"/></linearGradient></defs><rect width="1080" height="420" fill="url(#t)"/>`), left: 0, top: 0 })
    over9.push({ input: lg, left: Math.round(pp.x * 1080), top: Math.round(pp.y * 1920) })
  }
  const out9 = join(dir, `cover_9x16_${Date.now()}.jpg`)
  await sharp(full).extract({ left, top: 0, width: cw, height: 1080 }).resize(1080, 1920, { kernel: 'lanczos3' }).composite(over9).jpeg({ quality: 90 }).toFile(out9)

  const right = pick.face_x < 0.5, x0 = right ? 1280 - 64 : 64, anchor = right ? 'end' : 'start'
  const l2 = wrap(text, 18), s2 = 66, lh2 = s2 * 1.12, t2 = 720 - 170 - l2.length * lh2
  const text16 = svg(1280, 720, `<defs><linearGradient id="g" x1="${right ? 1 : 0}" y1="0" x2="${right ? 0 : 1}" y2="0"><stop offset="0" stop-color="${cfg.panel}" stop-opacity="0.95"/><stop offset="0.62" stop-color="${cfg.panel}" stop-opacity="0"/></linearGradient></defs><rect width="1280" height="720" fill="url(#g)"/>` +
    l2.map((l, i) => `<text x="${x0}" y="${t2 + i * lh2}" text-anchor="${anchor}" ${FONT} font-weight="800" font-size="${s2}">${hi(l, key, cfg.accent)}</text>`).join('') +
    (name ? `<text x="${x0}" y="${720 - 110}" text-anchor="${anchor}" ${FONT} font-weight="800" font-size="34" fill="#ffffff">${esc(name)}</text><text x="${x0}" y="${720 - 70}" text-anchor="${anchor}" ${FONT} font-weight="500" font-size="24" fill="#b9d6da">${esc(role.slice(0, 56))}</text>` : ''))
  const over16: OverlayOptions[] = [{ input: text16 }]
  if (logoFile) { const pp = cfg.cover_logo_pos['16x9']; over16.push({ input: await sharp(logoFile).resize({ width: Math.max(8, Math.round(pp.w * 1280)) }).png().toBuffer(), left: Math.round(pp.x * 1280), top: Math.round(pp.y * 720) }) }
  const out16 = join(dir, `cover_16x9_${Date.now()}.jpg`)
  await sharp(full).resize(1280, 720).composite(over16).jpeg({ quality: 90 }).toFile(out16)
  return { '9x16': out9, '16x9': out16 }
}

/** short_jobs 'cover': redraw the covers with the producer's cover text (seconds — the frame is kept from the render). */
export async function runShortCover(job: ShortJob): Promise<void> {
  const { s, v, cfg, plan } = await loadShort(job.short_id)
  const files = (s.files ?? {}) as Record<string, string | number>
  const dir = mkdtempSync(join(tmpdir(), 'short-c-'))
  const key = (name: string) => shortKey(s.event_id as string, v.id as string, s.id as string, name)
  try {
    let srcFile = join(dir, 'cover_src.jpg'), faceX = Number(files.cover_face_x ?? 0.5)
    const extra: Record<string, string | number> = {}
    if (files.cover_src) await downloadToFile(files.cover_src as string, srcFile)
    else {   // shorts rendered before covers kept their frame: pick it once now
      const cleanPath = (v.enhance_prep as { clean_path?: string | null } | null)?.clean_path
      if (!cleanPath) throw new Error('The cleaned video is missing.')
      const pick = await pickCoverFrame(await presignGet(cleanPath, 3600), plan, s.speaker_id as string | null, dir)
      srcFile = pick.file; faceX = pick.face_x
      await uploadFile(key('cover_src.jpg'), srcFile, 'image/jpeg'); extra.cover_src = key('cover_src.jpg'); extra.cover_face_x = faceX
    }
    const n = Number(files.cover_v ?? 0) + 1
    const covers = await composeCovers(srcFile, faceX, (s.cover_title as string | null) ?? plan.hook, (s.cover_keyword as string | null) ?? plan.keyword, s.speaker_id as string | null, cfg, dir)
    for (const [f, file] of Object.entries(covers)) { await uploadFile(key(`cover_${f}_v${n}.jpg`), file, 'image/jpeg'); extra[`cover_${f}`] = key(`cover_${f}_v${n}.jpg`) }
    extra.cover_v = n
    const { data: now } = await supabaseAdmin.from('session_video_shorts').select('files').eq('id', s.id).single()
    await supabaseAdmin.from('session_video_shorts').update({ files: { ...((now?.files ?? {}) as object), ...extra }, updated_at: new Date().toISOString() }).eq('id', s.id)
  } finally { rmSync(dir, { recursive: true, force: true }) }
}

// ── export: captions burned onto the master ──────────────────────────────────
export const CAPTION_STYLE = { size: { '9x16': 74, '16x9': 60 }, y9: 1340, ySplit: 960, bottom16: 70 }

async function captionList(lines: CapLine[], total: number, f: Fmt, dir: string, c: ShortsConfig): Promise<{ list: string; h: number }> {
  const { W } = dims(f), size = CAPTION_STYLE.size[f], h = Math.round(size * 1.6)
  const blank = join(dir, 'cap_blank.png')
  await sharp({ create: { width: W, height: h, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } }).png().toFile(blank)
  const entries: Array<[string, number]> = []; let t = 0, n = 0
  for (const fr0 of captionTimeline(lines, total)) {
    if (fr0.a > t + 0.02) { entries.push([blank, fr0.a - t]); t = fr0.a }
    const file = join(dir, `cap_${n++}.png`)
    await sharp(svg(W, h, `<text x="${W / 2}" y="${size * 1.12}" text-anchor="middle" ${FONT} font-weight="800" font-size="${size}" stroke="#000000" stroke-width="${size * 0.13}" paint-order="stroke" stroke-linejoin="round">` +
      fr0.words.map((w, i) => `<tspan fill="${i === fr0.hi ? c.accent : '#ffffff'}">${esc(w)}</tspan>`).join(' ') + `</text>`)).png().toFile(file)
    entries.push([file, fr0.b - t]); t = fr0.b
  }
  if (t < total) entries.push([blank, total - t])
  entries.push([blank, 0.04])
  const list = join(dir, 'captions.txt')
  writeFileSync(list, 'ffconcat version 1.0\n' + entries.map(([file, d]) => `file '${file}'\nduration ${Math.max(0.001, d).toFixed(3)}`).join('\n') + `\nfile '${blank}'\n`)
  return { list, h }
}

export async function runShortExport(job: ShortJob): Promise<void> {
  const f = (job.format ?? '9x16') as Fmt
  const { s, v, cfg, plan } = await loadShort(job.short_id)
  const files = (s.files ?? {}) as Record<string, string | number>
  if (!files[`master_${f}`]) throw new Error('This short has not finished rendering yet.')
  const rev = s.captions_rev as number
  const dir = mkdtempSync(join(tmpdir(), 'short-x-'))
  try {
    await logShortJob(job.id, `Burning captions (${f})`)
    const master = join(dir, 'master.mp4'); await downloadToFile(files[`master_${f}`] as string, master)
    const { H, vert } = dims(f), total = plan.dur.total
    const cap = await captionList(s.captions as CapLine[], total, f, dir, cfg)
    const splitExpr = plan.split.map(([a, b]) => `between(t,${a.toFixed(2)},${b.toFixed(2)})`).join('+') || '0'
    const y = vert ? `'if(${splitExpr},${CAPTION_STYLE.ySplit - Math.round(cap.h / 2)},${CAPTION_STYLE.y9 - Math.round(cap.h / 2)})'` : String(H - cap.h - CAPTION_STYLE.bottom16)
    void isSplitAt
    const out = join(dir, `hd_${f}.mp4`)
    await ff(['-i', master, '-f', 'concat', '-safe', '0', '-i', cap.list, '-filter_complex', `[1:v]format=rgba[c];[0:v][c]overlay=0:${y}:eof_action=pass:eval=frame,format=yuv420p[v]`,
      '-map', '[v]', '-map', '0:a', '-c:v', 'libx264', '-preset', 'fast', '-crf', '19', '-r', String(FPS), '-c:a', 'copy', '-movflags', '+faststart', out])
    const k = shortKey(s.event_id as string, v.id as string, s.id as string, `hd_${f}_r${rev}.mp4`)
    await uploadFile(k, out, 'video/mp4')
    // re-read: keep any concurrent change to other keys
    const { data: now } = await supabaseAdmin.from('session_video_shorts').select('files').eq('id', s.id).single()
    await supabaseAdmin.from('session_video_shorts').update({ files: { ...((now?.files ?? {}) as object), [`hd_${f}`]: k, [`hd_rev_${f}`]: rev }, updated_at: new Date().toISOString() }).eq('id', s.id)
  } finally { rmSync(dir, { recursive: true, force: true }) }
}
