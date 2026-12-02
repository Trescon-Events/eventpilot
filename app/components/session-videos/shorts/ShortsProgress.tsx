'use client'

import { useEffect, useState } from 'react'
import { Button } from '@/app/components/ui'

/* The big "this is running" panel while shorts are being found and rendered: an overall progress bar, the steps with ticks, what the
   worker is doing right now (its live log line), elapsed time, and Cancel (asked twice). Progress is read from the plan job's log lines
   (worker/session-video/shorts-plan.ts) and then from how many shorts have finished rendering. */

type PlanJob = { status: string; created_at?: string; started_at?: string | null; log: Array<{ at: string; line: string }> } | null
type ShortLite = { status: 'queued' | 'rendering' | 'ready' | 'failed'; progress: string | null; title: string }

const STEPS = ['Word timing', 'Best moments', 'Teasers', 'Framing the speakers', 'Rendering'] as const

/** Which step the plan is on (0–3; 4 = planned, rendering) and roughly how far through planning (0–1). */
function planStage(job: PlanJob): { step: number; frac: number; hint: string } {
  if (!job || !job.started_at) return { step: 0, frac: 0.01, hint: 'Waiting for a free worker — it starts in a moment.' }
  const lines = job.log.map(l => l.line), has = (p: string) => lines.some(l => l.startsWith(p))
  if (lines.some(l => / planned; rendering$/.test(l))) return { step: 4, frac: 1, hint: '' }
  const planning = lines.filter(l => l.startsWith('Planning: ')).length
  if (planning) return { step: 3, frac: 0.7 + Math.min(0.28, planning * 0.04), hint: 'Finding faces and deciding the crops and split screens for each clip.' }
  if (has('Fetching the cleaned video') || has('Joining the cleaned')) return { step: 3, frac: 0.55, hint: 'Downloading the cleaned video (1–2 GB) to frame the speakers — usually the longest wait, about 5–7 minutes.' }
  if (has('Listening to the teaser')) return { step: 2, frac: 0.45, hint: 'The AI listens to three teaser options per clip and keeps the strongest.' }
  if (has('Choosing the best moments')) return { step: 1, frac: 0.3, hint: 'The AI reads the whole session and picks complete moments — about 1–2 minutes.' }
  if (lines.some(l => / words timed$/.test(l))) return { step: 1, frac: 0.25, hint: '' }
  if (has('Timing every word')) return { step: 0, frac: 0.12, hint: 'Timing every word so the captions land exactly — 1–3 minutes.' }
  return { step: 0, frac: 0.05, hint: 'Measuring the pauses in the audio.' }
}

const clock = (ms: number) => { const s = Math.max(0, Math.round(ms / 1000)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}` }

export default function ShortsProgress({ planning, planJob, shorts, onCancel }: { planning: boolean; planJob: PlanJob; shorts: ShortLite[]; onCancel: () => Promise<void> }) {
  const [now, setNow] = useState(() => Date.now())
  const [ask, setAsk] = useState<0 | 1 | 2>(0)
  const [busy, setBusy] = useState(false)
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(t) }, [])

  const ps = planning ? planStage(planJob) : { step: 4, frac: 1, hint: '' }
  const total = shorts.length, done = shorts.filter(s => s.status === 'ready' || s.status === 'failed').length, rendering = shorts.filter(s => s.status === 'rendering')
  // planning is the first 70% of the bar, rendering the last 30%
  const pct = ps.step < 4 ? Math.round(ps.frac * 70) : Math.round(70 + 30 * (total ? (done + rendering.length * 0.5) / total : 0))
  const startedAt = planJob?.started_at ?? planJob?.created_at
  const elapsed = startedAt && planning ? clock(now - new Date(startedAt).getTime()) : null
  const live = ps.step < 4 ? (planJob?.log.slice(-1)[0]?.line ?? 'Queued') : rendering.length ? `Rendering ${rendering.map(r => `“${r.title}”${r.progress ? ` (${r.progress.toLowerCase()})` : ''}`).join(', ')}` : 'Waiting for a free worker to render the next clip'
  const hint = ps.step < 4 ? ps.hint : `Each short takes about 5 minutes; up to four render side by side. Each clip appears below only when it is completely finished.`
  const beforeSave = ps.step < 4

  async function cancel() { setBusy(true); try { await onCancel(); setAsk(0) } finally { setBusy(false) } }

  return (
    <div role="status" aria-live="polite" style={{ display: 'grid', gap: 12, padding: '18px 20px', border: '2px solid var(--teal-mid)', borderRadius: 14, background: 'var(--card)' }}>
      <div style={{ display: 'flex', gap: 12, alignItems: 'baseline', flexWrap: 'wrap' }}>
        <div style={{ fontSize: 17, fontWeight: 800, color: 'var(--ink)', flex: 1 }}>{beforeSave ? 'Generating shorts — finding the best moments' : `Rendering shorts — ${done} of ${total} ready`}</div>
        <div style={{ fontSize: 22, fontWeight: 800, color: 'var(--teal-mid)', fontVariantNumeric: 'tabular-nums' }}>{pct}%</div>
      </div>
      <div style={{ height: 14, borderRadius: 7, background: 'var(--surface)', overflow: 'hidden', border: '1px solid var(--border-light)' }}>
        <div style={{ width: `${Math.max(2, pct)}%`, height: '100%', background: 'var(--teal-mid)', transition: 'width .8s ease', backgroundImage: 'linear-gradient(45deg, color-mix(in srgb, var(--card) 22%, transparent) 25%, transparent 25%, transparent 50%, color-mix(in srgb, var(--card) 22%, transparent) 50%, color-mix(in srgb, var(--card) 22%, transparent) 75%, transparent 75%)', backgroundSize: '28px 28px', animation: 'sv-stripes 1s linear infinite' }} />
      </div>
      <style>{'@keyframes sv-stripes { from { background-position: 0 0 } to { background-position: 28px 0 } }'}</style>
      <div style={{ display: 'flex', gap: 14, flexWrap: 'wrap', fontSize: 12.5 }}>
        {STEPS.map((name, i) => {
          const state = i < ps.step ? 'done' : i === ps.step ? 'now' : 'next'
          return <span key={name} style={{ color: state === 'done' ? 'var(--success)' : state === 'now' ? 'var(--ink)' : 'var(--ink4)', fontWeight: state === 'now' ? 800 : 500 }}>
            {state === 'done' ? '✓' : state === 'now' ? '●' : '○'} {name}{name === 'Rendering' && total && ps.step === 4 ? ` (${done}/${total})` : ''}
          </span>
        })}
      </div>
      {ps.step === 4 && total > 0 && (
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
          {shorts.map((x, i) => <span key={i} style={{ fontSize: 12, padding: '3px 9px', borderRadius: 999, border: '1px solid var(--border-light)', color: x.status === 'ready' ? 'var(--success)' : x.status === 'failed' ? 'var(--red)' : x.status === 'rendering' ? 'var(--ink)' : 'var(--ink4)' }}>
            {x.status === 'ready' ? '✓' : x.status === 'failed' ? '✕' : x.status === 'rendering' ? '●' : '○'} {x.title}
          </span>)}
        </div>
      )}
      <div style={{ display: 'grid', gap: 3 }}>
        <div style={{ fontSize: 13.5, color: 'var(--ink)', fontWeight: 600 }}>Now: {live}</div>
        {hint && <div style={{ fontSize: 12.5, color: 'var(--ink3)' }}>{hint}</div>}
        <div style={{ fontSize: 12, color: 'var(--ink4)' }}>{elapsed ? `Running for ${elapsed} · ` : ''}Usually 10–20 minutes in all. You can leave this page — it keeps going on the server.</div>
      </div>
      <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
        {ask === 0 && <Button variant="ghost" onClick={() => setAsk(1)}>Cancel generation…</Button>}
        {ask === 1 && <>
          <span style={{ fontSize: 13, color: 'var(--ink)' }}>Stop generating? {beforeSave ? 'Your current shorts stay exactly as they are.' : 'Clips that finished rendering stay; the rest stop and can be retried one by one.'}</span>
          <Button variant="ghost" onClick={() => setAsk(2)}>Yes, stop it</Button>
          <Button variant="teal" onClick={() => setAsk(0)}>Keep going</Button>
        </>}
        {ask === 2 && <>
          <span style={{ fontSize: 13, color: 'var(--red)', fontWeight: 700 }}>Are you sure? The work done so far is lost and cannot be resumed.</span>
          <Button variant="red" disabled={busy} onClick={() => void cancel()}>{busy ? 'Stopping…' : 'Stop now'}</Button>
          <Button variant="teal" disabled={busy} onClick={() => setAsk(0)}>Keep going</Button>
        </>}
      </div>
    </div>
  )
}
