'use client'

import Link from 'next/link'
import { Button } from '@/app/components/ui'

/* "Prepare" — the shared first stage of a session video. Both the full video (the numbered steps below) and the shorts start from the same
   four things: the uploaded original, its transcript, the voices named (the one step that needs a person: the shorts planner reads who is
   speaking from the named voices, and the cover's speaker name and role come from that), and the cleaned copy. This card shows them in one
   place, with the live step, and turns green ("Ready") when both the full-video steps and the shorts can begin. Pure display: it reads what
   the page already loads. */

type Job = { kind: string; status: string; error: string | null; log: Array<{ at: string; line: string }> | null }
type VideoLite = { status: string; size_bytes: number | null; bytes_transferred: number | null; error: string | null } | null
type State = 'waiting' | 'running' | 'done' | 'failed' | 'needs'

const BEFORE_TRANSCRIPT = new Set(['uploaded', 'ingesting', 'ingested', 'transcribing'])
const AFTER_TRANSCRIPT = new Set(['transcribed', 'text_pending', 'ready', 'approved'])
const latest = (j?: Job) => j?.log?.length ? j.log[j.log.length - 1].line : null

export type PrepareState = { steps: Array<{ name: string; state: State; note: string }>; pct: number; ready: boolean; failed: boolean; error: string | null }

/** What the three prepare steps are doing, worked out from the video row and its jobs. Exported so the list page can show the same status. */
export function prepareState(video: VideoLite, jobs: Job[], cleanReady: boolean, voicesNamed: boolean): PrepareState {
  const job = (k: string) => jobs.find(j => j.kind === k && (j.status === 'running' || j.status === 'queued')) ?? jobs.find(j => j.kind === k)
  const st = video?.status ?? ''
  const failed = st === 'failed'
  const uploadDone = !!video && st !== 'uploading'
  const upPct = video?.size_bytes ? Math.round(100 * (video.bytes_transferred ?? 0) / video.size_bytes) : 0
  const upload: State = !video ? 'waiting' : st === 'uploading' ? 'running' : 'done'
  const transcript: State = AFTER_TRANSCRIPT.has(st) ? 'done' : failed && uploadDone && !BEFORE_TRANSCRIPT.has(st) ? 'failed' : BEFORE_TRANSCRIPT.has(st) ? 'running' : failed ? 'failed' : 'waiting'
  const voices: State = voicesNamed ? 'done' : transcript === 'done' ? 'needs' : 'waiting'
  const prep = job('enhance_prep')
  const clean: State = cleanReady ? 'done' : prep?.status === 'failed' ? 'failed' : prep && (prep.status === 'running' || prep.status === 'queued') ? 'running' : 'waiting'
  const steps = [
    { name: 'Upload', state: upload, note: !video ? 'Not uploaded yet (Step 2)' : st === 'uploading' ? `${upPct}% copied` : 'Original is stored' },
    { name: 'Transcript', state: transcript, note: transcript === 'done' ? 'Words and voices found' : transcript === 'running' ? (latest(job('transcribe')) ?? latest(job('ingest')) ?? 'Analysing the audio…') : transcript === 'failed' ? 'Stopped with an error' : 'Starts after the upload' },
    { name: 'Name voices', state: voices, note: voices === 'done' ? 'Every voice is matched to a speaker' : voices === 'needs' ? 'Needs you: match each voice to a speaker (Step 3)' : 'Starts after the transcript' },
    { name: 'Cleaned video', state: clean, note: clean === 'done' ? 'Picture and sound corrected' : clean === 'running' ? (prep?.status === 'queued' ? 'Waiting for a free worker' : (latest(prep) ?? 'Correcting picture and sound…')) : clean === 'failed' ? 'Stopped with an error' : 'Starts after the upload' },
  ] as PrepareState['steps']
  const score = steps.reduce((n, s) => n + (s.state === 'done' ? 1 : s.state === 'running' ? 0.5 : s.state === 'needs' ? 0.25 : 0), 0)
  const bad = steps.some(s => s.state === 'failed')
  return { steps, pct: Math.round(100 * score / steps.length), ready: steps.every(s => s.state === 'done'), failed: bad, error: video?.error ?? jobs.find(j => j.status === 'failed' && j.error)?.error ?? null }
}

const ICON: Record<State, string> = { done: '✓', running: '●', waiting: '○', failed: '✕', needs: '!' }
const TONE: Record<State, string> = { done: 'var(--success)', running: 'var(--teal-mid)', waiting: 'var(--ink4)', failed: 'var(--red)', needs: 'var(--amber)' }

export default function PrepareCard({ eventId, sessionId, video, jobs, cleanReady, voicesNamed, onRetry }: { eventId: string; sessionId: string; video: VideoLite; jobs: Job[]; cleanReady: boolean; voicesNamed: boolean; onRetry: () => void }) {
  const p = prepareState(video, jobs, cleanReady, voicesNamed)
  const border = p.ready ? 'var(--success)' : p.failed ? 'var(--red)' : 'var(--teal-mid)'
  const live = p.steps.find(s => s.state === 'running' || s.state === 'needs')
  return (
    <section aria-label="Prepare" style={{ display: 'grid', gap: 10, padding: '14px 16px', margin: '0 0 12px', border: `2px solid ${border}`, borderRadius: 14, background: 'var(--card)' }}>
      <div style={{ display: 'flex', gap: 10, alignItems: 'baseline', flexWrap: 'wrap' }}>
        <div style={{ fontSize: 15, fontWeight: 800, color: 'var(--ink)', flex: 1 }}>
          Prepare <span style={{ fontWeight: 500, color: 'var(--ink3)', fontSize: 12.5 }}>· shared by the full video and the shorts</span>
        </div>
        <div style={{ fontSize: 13, fontWeight: 800, color: p.ready ? 'var(--success)' : p.failed ? 'var(--red)' : 'var(--teal-mid)' }}>
          {p.ready ? '✓ Ready' : p.failed ? 'Needs attention' : `${p.pct}%`}
        </div>
      </div>
      {!p.ready && (
        <div style={{ height: 8, borderRadius: 4, background: 'var(--surface)', overflow: 'hidden', border: '1px solid var(--border-light)' }}>
          <div style={{ width: `${Math.max(2, p.pct)}%`, height: '100%', background: p.failed ? 'var(--red)' : 'var(--teal-mid)', transition: 'width .6s ease' }} />
        </div>
      )}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))', gap: 8 }}>
        {p.steps.map(s => (
          <div key={s.name} style={{ display: 'grid', gap: 2, padding: '8px 10px', borderRadius: 10, border: '1px solid var(--border-light)', minWidth: 0 }}>
            <div style={{ fontSize: 13, fontWeight: 700, color: TONE[s.state] }}>{ICON[s.state]} {s.name}</div>
            <div style={{ fontSize: 12, color: 'var(--ink3)', overflowWrap: 'anywhere' }}>{s.note}</div>
          </div>
        ))}
      </div>
      {p.failed && (
        <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
          <span style={{ fontSize: 12.5, color: 'var(--red)', flex: 1, overflowWrap: 'anywhere' }}>{p.error ? p.error.slice(0, 220) : 'A preparing step stopped.'}</span>
          <Button variant="ghost" onClick={onRetry}>Retry</Button>
        </div>
      )}
      {p.ready ? (
        <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
          <span style={{ fontSize: 13, color: 'var(--ink2)' }}>Choose what to make from this video:</span>
          <Link href={`/admin/events/${eventId}/session-videos/${sessionId}/shorts`} style={{ textDecoration: 'none' }}><Button variant="teal">Make shorts</Button></Link>
          <span style={{ fontSize: 12.5, color: 'var(--ink3)' }}>or carry on with the full video (the steps below).</span>
        </div>
      ) : !p.failed && live && (
        <div style={{ fontSize: 12.5, color: 'var(--ink3)' }}>Shorts and the later full-video steps unlock when this is ready. The automatic steps keep going on the server, so you can leave this page.</div>
      )}
    </section>
  )
}
