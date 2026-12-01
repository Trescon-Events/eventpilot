'use client'

/* eslint-disable no-restricted-syntax -- the caption colours (white text, black outline, black letterbox) must match what is burned into the VIDEO, not the app theme */

import { forwardRef, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react'
import { captionTimeline, frameAt, isSplitAt, type CapLine } from '@/app/lib/session-videos/shorts-logic'

/* The low-res preview of a short with its captions drawn LIVE on top — the same caption timeline the worker burns into the HD file
   (shorts-logic.captionTimeline), at the same size and position. So a caption edit shows immediately, without re-rendering anything. */

export type Fmt = '9x16' | '16x9'
export type PlayerHandle = { seek: (t: number) => void; play: () => void }
type Props = { src: string | null; poster?: string | null; fmt: Fmt; lines: CapLine[]; split: Array<[number, number]>; total: number; accent: string; autoPlay?: boolean; muted?: boolean; controls?: boolean; onTime?: (t: number) => void; style?: React.CSSProperties }

// Same numbers as worker/session-video/shorts-render.ts CAPTION_STYLE (on the 1080-wide / 1920-wide frame).
const SIZE = { '9x16': 74 / 1080, '16x9': 60 / 1920 }

const ShortPlayer = forwardRef<PlayerHandle, Props>(function ShortPlayer({ src, poster, fmt, lines, split, total, accent, autoPlay, muted, controls = true, onTime, style }, ref) {
  const video = useRef<HTMLVideoElement>(null), box = useRef<HTMLDivElement>(null)
  const [t, setT] = useState(0), [w, setW] = useState(0), [paused, setPaused] = useState(!autoPlay)
  const timeline = useMemo(() => captionTimeline(lines, total), [lines, total])
  useImperativeHandle(ref, () => ({ seek: (s: number) => { if (video.current) { video.current.currentTime = s; void video.current.play().catch(() => undefined) } }, play: () => { void video.current?.play().catch(() => undefined) } }), [])

  const onTimeRef = useRef(onTime)
  useEffect(() => { onTimeRef.current = onTime })
  useEffect(() => {   // smooth time (timeupdate fires only ~4×/s, too coarse for word highlighting)
    let raf = 0, last = -1
    const tick = () => { const v = video.current; if (v && v.currentTime !== last) { last = v.currentTime; setT(last); onTimeRef.current?.(last) } raf = requestAnimationFrame(tick) }
    raf = requestAnimationFrame(tick); return () => cancelAnimationFrame(raf)
  }, [])
  useEffect(() => {
    const el = box.current; if (!el) return
    const ro = new ResizeObserver(() => setW(el.clientWidth)); ro.observe(el); setW(el.clientWidth); return () => ro.disconnect()
  }, [])

  const f = frameAt(timeline, t)
  const size = w * SIZE[fmt], vert = fmt === '9x16'
  const h = w * (vert ? 16 / 9 : 9 / 16)
  // vertical: centred on y=1340/1920 (or the split seam at 960); wide: 70 px above the bottom of 1080
  const centreY = vert ? h * ((isSplitAt(split, t) ? 960 : 1340) / 1920) : h - h * (70 / 1080) - size * 0.8
  return (
    <div ref={box} style={{ position: 'relative', aspectRatio: vert ? '9 / 16' : '16 / 9', background: '#000', borderRadius: 10, overflow: 'hidden', ...style }}>
      {src ? <video ref={video} src={src} poster={poster ?? undefined} controls={controls} autoPlay={autoPlay} muted={muted} playsInline preload="metadata" onPlay={() => setPaused(false)} onPause={() => setPaused(true)} onEnded={() => setPaused(true)} style={{ position: 'absolute', inset: 0, width: '100%', height: '100%' }} />
        : <div style={{ position: 'absolute', inset: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#aaa', fontSize: 13 }}>Rendering…</div>}
      {f && size > 0 && (
        <div aria-hidden style={{ position: 'absolute', left: 0, right: 0, top: centreY - size * 0.8, textAlign: 'center', pointerEvents: 'none', padding: '0 4%',
          fontFamily: 'Inter, "Helvetica Neue", Helvetica, Arial, sans-serif', fontWeight: 800, fontSize: size, lineHeight: 1.6, whiteSpace: 'nowrap' }}>
          {f.words.map((word, i) => (
            <span key={i} style={{ color: i === f.hi ? accent : '#fff', WebkitTextStroke: `${size * 0.13}px #000`, paintOrder: 'stroke fill' }}>{word}{i < f.words.length - 1 ? ' ' : ''}</span>
          ))}
        </div>
      )}
      {src && controls && paused && (
        // a big play button in the middle (the native one is small and tucked in the corner)
        <button type="button" aria-label="Play" onClick={() => { void video.current?.play().catch(() => undefined) }}
          style={{ position: 'absolute', left: '50%', top: '50%', transform: 'translate(-50%, -50%)', width: 76, height: 76, borderRadius: '50%', border: '2px solid rgba(255,255,255,0.85)', background: 'rgba(0,0,0,0.55)', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 0, boxShadow: '0 4px 18px rgba(0,0,0,0.45)' }}>
          <svg width="30" height="30" viewBox="0 0 24 24" aria-hidden><path d="M8 5v14l11-7z" fill="#fff" /></svg>
        </button>
      )}
    </div>
  )
})
export default ShortPlayer
