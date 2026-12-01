'use client'

/* eslint-disable @next/next/no-img-element -- the uploaded logo (our own storage) on a mock frame */
/* eslint-disable no-restricted-syntax -- the mock frames stand in for VIDEO (dark stage backgrounds), not app theme colours */

import { useRef, useState } from 'react'
import type { MarkPos } from '@/app/lib/session-videos/shorts-logic'

/* Position and size the logo overlay on both formats: drag it on the frame, size it with the slider. Positions are stored as fractions
   of the frame, exactly what the worker uses (shorts-render.ts), so what you place here is where it appears in the video. */

type Fmt = '9x16' | '16x9'
const FRAME: Record<Fmt, { w: number; h: number; label: string; videoW: number }> = { '9x16': { w: 270, h: 480, label: 'Vertical 9:16', videoW: 1080 }, '16x9': { w: 480, h: 270, label: 'Wide 16:9', videoW: 1920 } }
const SNAP = 5          // preview px: closer than this snaps (≈ 20 px in the video)
const TEAL = '#29E9D7'
type Guide = { side: 'left' | 'right'; edge: 'top' | 'bottom'; mh: number; mv: number; equal: boolean; centred: boolean }
const KEYFRAMES = `@keyframes sv-logo-in { 0% { transform: scale(.55); opacity: 0 } 60% { transform: scale(1.08); opacity: 1 } 100% { transform: scale(1); opacity: 1 } }
@keyframes sv-logo-out { 0% { transform: scale(1); opacity: 1 } 100% { transform: scale(.8); opacity: 0 } }`

/** `videoW`: the real width of each picture (for the px readout) — 1080 / 1920 for the video, 1080 / 1280 for the covers. `animate`: show the
    animation preview (video logo only). `labels`: what to call the two frames. */
export default function LogoPlacer({ url, pos, onChange, videoW, animate = true, labels }: { url: string; pos: Record<Fmt, MarkPos>; onChange: (fmt: Fmt, p: MarkPos) => void; videoW?: Record<Fmt, number>; animate?: boolean; labels?: Record<Fmt, string> }) {
  const [ratio, setRatio] = useState(1)            // logo height / width
  const [anim, setAnim] = useState<'idle' | 'in' | 'out'>('idle')
  const timers = useRef<Array<ReturnType<typeof setTimeout>>>([])

  function play() {
    timers.current.forEach(clearTimeout)
    setAnim('in')
    timers.current = [setTimeout(() => setAnim('out'), 1900), setTimeout(() => setAnim('idle'), 2500)]
  }

  return (
    <div style={{ display: 'grid', gap: 10 }}>
      <style>{KEYFRAMES}</style>
      <div style={{ display: 'flex', gap: 18, alignItems: 'flex-start', flexWrap: 'wrap' }}>
        {(['9x16', '16x9'] as Fmt[]).map(f => (
          <Frame key={f} fmt={f} url={url} p={pos[f]} ratio={ratio} anim={anim} onRatio={setRatio} onChange={p => onChange(f, p)} videoW={videoW?.[f]} label={labels?.[f]} />
        ))}
      </div>
      {animate && <div><button type="button" onClick={play} style={{ background: 'none', border: '1px solid var(--border-light)', borderRadius: 8, padding: '6px 11px', cursor: 'pointer', color: 'var(--ink2)', fontSize: 12.5, fontFamily: 'inherit' }}>▶ Preview the animation</button></div>}
    </div>
  )
}

function Frame({ fmt, url, p, ratio, anim, onRatio, onChange, videoW, label: frameLabel }: { fmt: Fmt; url: string; p: MarkPos; ratio: number; anim: 'idle' | 'in' | 'out'; onRatio: (r: number) => void; onChange: (p: MarkPos) => void; videoW?: number; label?: string }) {
  const F = { ...FRAME[fmt], videoW: videoW ?? FRAME[fmt].videoW, label: frameLabel ?? FRAME[fmt].label }, box = useRef<HTMLDivElement>(null)
  const drag = useRef<{ dx: number; dy: number } | null>(null)
  const [guide, setGuide] = useState<Guide | null>(null)
  const lw = p.w * F.w, lh = lw * ratio
  const scale = F.videoW / F.w   // preview px → video px
  const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v))
  /* While dragging: the margins to the nearest side and the nearest top/bottom edge. When they are within SNAP of each other the logo
     snaps so both are exactly equal (same gap from both edges, in any corner); it also snaps to the horizontal centre. */
  const move = (cx: number, cy: number) => {
    const r = box.current?.getBoundingClientRect(); if (!r || !drag.current) return
    let x = clamp(cx - r.left - drag.current.dx, 0, F.w - lw), y = clamp(cy - r.top - drag.current.dy, 0, F.h - lh)
    const side = x + lw / 2 < F.w / 2 ? 'left' : 'right', edge = y + lh / 2 < F.h / 2 ? 'top' : 'bottom'
    let mh = side === 'left' ? x : F.w - x - lw, mv = edge === 'top' ? y : F.h - y - lh
    const centred = Math.abs(x + lw / 2 - F.w / 2) < SNAP
    let equal = false
    if (centred) x = F.w / 2 - lw / 2
    else if (Math.abs(mh - mv) < SNAP) {
      const m = Math.round((mh + mv) / 2); mh = mv = m; equal = true
      x = side === 'left' ? m : F.w - lw - m; y = edge === 'top' ? m : F.h - lh - m
    }
    setGuide({ side, edge, mh, mv, equal, centred })
    onChange({ ...p, x: +(x / F.w).toFixed(4), y: +(y / F.h).toFixed(4) })
  }
  const gx = p.x * F.w, gy = p.y * F.h
  const label = (v: number) => `${Math.round(v * scale)} px`
  return (
    <div style={{ display: 'grid', gap: 6 }}>
      <div style={{ fontSize: 11.5, fontWeight: 700, color: 'var(--ink3)' }}>{F.label} — drag the logo</div>
      <div ref={box} style={{ position: 'relative', width: F.w, height: F.h, borderRadius: 10, overflow: 'hidden', border: '1px solid var(--border-light)', touchAction: 'none',
        background: 'radial-gradient(ellipse at 50% 60%, #3a4d5e 0%, #1a2732 55%, #0c141b 100%)' }}>
        <div aria-hidden style={{ position: 'absolute', left: '30%', right: '30%', top: '28%', bottom: 0, borderRadius: '45% 45% 0 0', background: 'rgba(255,255,255,0.06)' }} />
        <img src={url} alt="Logo" draggable={false}
          onLoad={e => { const i = e.currentTarget; if (i.naturalWidth) onRatio(i.naturalHeight / i.naturalWidth) }}
          onPointerDown={e => { const r = e.currentTarget.getBoundingClientRect(); drag.current = { dx: e.clientX - r.left, dy: e.clientY - r.top }; e.currentTarget.setPointerCapture(e.pointerId) }}
          onPointerMove={e => move(e.clientX, e.clientY)}
          onPointerUp={() => { drag.current = null; setGuide(null) }}
          onPointerCancel={() => { drag.current = null; setGuide(null) }}
          style={{ position: 'absolute', left: p.x * F.w, top: p.y * F.h, width: lw, height: 'auto', cursor: 'grab', userSelect: 'none', filter: 'drop-shadow(1px 2px 3px rgba(0,0,0,.55))', outline: '1px dashed rgba(255,255,255,0.35)', outlineOffset: 2,
            transformOrigin: 'center', animation: anim === 'in' ? 'sv-logo-in .48s ease-out both' : anim === 'out' ? 'sv-logo-out .48s ease-in both' : undefined }} />
        {(() => {
          // Two thin guides along the logo's outer edges (the side and the top/bottom it is nearest), always shown; teal when the gaps are equal.
          const side = gx + lw / 2 < F.w / 2 ? 'left' : 'right', edge = gy + lh / 2 < F.h / 2 ? 'top' : 'bottom'
          const mh = side === 'left' ? gx : F.w - gx - lw, mv = edge === 'top' ? gy : F.h - gy - lh
          const equal = Math.abs(mh - mv) < 0.75, centred = Math.abs(gx + lw / 2 - F.w / 2) < 0.75
          const c = equal ? TEAL : 'rgba(255,255,255,0.22)', active = !!guide
          return <div aria-hidden style={{ position: 'absolute', inset: 0, pointerEvents: 'none' }}>
            <div style={{ position: 'absolute', top: 0, bottom: 0, left: side === 'left' ? gx : gx + lw, borderLeft: `1px solid ${c}`, opacity: active || equal ? 1 : 0.8 }} />
            <div style={{ position: 'absolute', left: 0, right: 0, top: edge === 'top' ? gy : gy + lh, borderTop: `1px solid ${c}`, opacity: active || equal ? 1 : 0.8 }} />
            {centred && <div style={{ position: 'absolute', top: 0, bottom: 0, left: F.w / 2, borderLeft: `1px dashed ${TEAL}` }} />}
          </div>
        })()}
      </div>
      {(() => {
        const side = gx + lw / 2 < F.w / 2 ? 'left' : 'right', edge = gy + lh / 2 < F.h / 2 ? 'top' : 'bottom'
        const mh = side === 'left' ? gx : F.w - gx - lw, mv = edge === 'top' ? gy : F.h - gy - lh, equal = Math.abs(mh - mv) < 0.75
        return <div style={{ fontSize: 12, color: equal ? 'var(--teal-mid)' : 'var(--ink3)', width: F.w, fontVariantNumeric: 'tabular-nums' }}>
          ↔ {label(mh)} from the {side} · ↕ {label(mv)} from the {edge}{equal ? ' — equal ✓' : ''}
        </div>
      })()}
      <label style={{ fontSize: 12, color: 'var(--ink2)', display: 'flex', gap: 8, alignItems: 'center', width: F.w }}>
        Size
        <input type="range" min={0.02} max={0.4} step={0.005} value={p.w} onChange={e => { const w = Number(e.target.value); onChange({ ...p, w, x: clamp(p.x, 0, 1 - w) }) }} style={{ flex: 1 }} />
        <span style={{ width: 34, textAlign: 'right' }}>{Math.round(p.w * 100)}%</span>
      </label>
    </div>
  )
}
