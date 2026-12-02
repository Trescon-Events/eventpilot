'use client'

/* eslint-disable @next/next/no-img-element -- covers come from our own storage (signed links) */

import { use, useCallback, useEffect, useMemo, useState } from 'react'
import ShortPlayer from '@/app/components/session-videos/shorts/ShortPlayer'
import type { CapLine } from '@/app/lib/session-videos/shorts-logic'

/* Review of short clips before they go on social media (1 Dec 2026) — opened from the review email. No login: the private link is the key.
   Each clip: watch it (captions as they will appear), see its cover, then Approve / Approve with comments / Request changes / Reject.
   One Submit at the end — it is only possible once every clip has an answer. Internal reviews need everyone; a client review is settled by
   the first submission. */

type Decision = 'approved' | 'approved_with_comments' | 'changes_requested' | 'rejected'
type Clip = { id: string; title: string; summary: string | null; duration_s: number; teaser: string; preview: string | null; cover_9x16: string | null; cover_16x9: string | null; captions: CapLine[]; split: Array<[number, number]>; total: number; changed: boolean; outcome: Decision | null; mine: { decision: Decision; comment: string | null } | null }
type Data = {
  layer: 'internal' | 'client'; event_name: string; session_title: string; recipient_name: string; accent: string | null
  round_status: string; resolved_by_name: string | null; my_status: string; sent_by_name: string | null; message: string | null; rule: string
  others: Array<{ name: string; status: string; answers: Record<string, { decision: Decision; comment: string | null }> }>
  clips: Clip[]
}
const LABEL: Record<Decision, string> = { approved: 'Approve', approved_with_comments: 'Approve with comments', changes_requested: 'Request changes', rejected: 'Reject' }
const DONE: Record<Decision, string> = { approved: 'Approved', approved_with_comments: 'Approved with comments', changes_requested: 'Changes requested', rejected: 'Rejected' }
const needsComment = (d: Decision) => d === 'approved_with_comments' || d === 'changes_requested'
const dur = (s: number) => `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, '0')}`

const STYLES = `
  .sr-shell { min-height: 100vh; background: var(--surface); color: var(--ink); font-family: var(--font-manrope), Manrope, system-ui, sans-serif; padding: clamp(16px, 4vw, 40px) 16px 120px; }
  .sr-wrap { max-width: 1080px; margin: 0 auto; display: grid; gap: 18px; }
  .sr-eyebrow { font-size: 12px; font-weight: 800; letter-spacing: .08em; text-transform: uppercase; color: var(--teal); }
  .sr-h1 { font-size: clamp(20px, 3vw, 28px); font-weight: 900; line-height: 1.25; margin: 4px 0 0; }
  .sr-sub { font-size: 13.5px; color: var(--ink3); line-height: 1.55; }
  .sr-card { background: var(--card); border: 1px solid var(--border); border-radius: 12px; padding: 16px; display: grid; gap: 12px; }
  .sr-clip { display: grid; gap: 16px; grid-template-columns: minmax(0, 1fr); }
  @media (min-width: 820px) { .sr-clip { grid-template-columns: 280px minmax(0, 1fr); } }
  .sr-title { font-size: 17px; font-weight: 800; line-height: 1.35; }
  .sr-label { font-size: 11.5px; font-weight: 800; letter-spacing: .06em; text-transform: uppercase; color: var(--ink3); }
  .sr-row { display: flex; gap: 8px; flex-wrap: wrap; align-items: center; }
  .sr-btn { padding: 9px 14px; border-radius: 10px; border: 1.5px solid var(--border); background: transparent; color: var(--ink2); font-weight: 800; font-size: 13.5px; cursor: pointer; font-family: inherit; }
  .sr-btn[disabled] { opacity: .5; cursor: default; }
  .sr-on-ok { background: var(--teal); border-color: var(--teal); color: white; }
  .sr-on-warn { border-color: var(--amber); color: var(--amber); background: transparent; }
  .sr-on-bad { border-color: var(--red); color: white; background: var(--red); }
  .sr-text { width: 100%; box-sizing: border-box; min-height: 70px; resize: vertical; padding: 9px 11px; border-radius: 8px; border: 1px solid var(--border); background: var(--surface); color: var(--ink); font-size: 14px; font-family: inherit; }
  .sr-banner { padding: 12px 16px; border-radius: 10px; font-size: 14px; line-height: 1.55; background: var(--card); border: 1px solid var(--border); }
  .sr-bar { position: fixed; left: 0; right: 0; bottom: 0; background: var(--card); border-top: 1px solid var(--border); padding: 12px 16px; }
  .sr-bar-in { max-width: 1080px; margin: 0 auto; display: flex; gap: 12px; align-items: center; flex-wrap: wrap; }
  .sr-submit { padding: 12px 22px; border-radius: 10px; border: none; background: var(--teal); color: white; font-weight: 800; font-size: 15px; cursor: pointer; font-family: inherit; }
  .sr-submit[disabled] { opacity: .45; cursor: default; }
  .sr-covers { display: flex; gap: 8px; align-items: flex-end; flex-wrap: wrap; }
  .sr-covers img { border-radius: 6px; border: 1px solid var(--border); cursor: zoom-in; }
  .sr-zoom { position: fixed; inset: 0; background: rgba(0,0,0,.75); display: flex; align-items: center; justify-content: center; padding: 20px; z-index: 50; cursor: zoom-out; }
  .sr-zoom img { max-width: 100%; max-height: 92vh; border-radius: 10px; }
  .sr-zoom-bar { display: flex; gap: 14px; align-items: center; color: white; font-size: 15px; font-weight: 700; }
  .sr-zoom-close { background: rgba(255,255,255,.15); color: white; border: 1px solid rgba(255,255,255,.4); border-radius: 8px; padding: 5px 12px; cursor: pointer; font-size: 13px; font-family: inherit; }
`

export default function ShortsReviewPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = use(params)
  const [data, setData] = useState<Data | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [ans, setAns] = useState<Record<string, { decision: Decision | null; comment: string }>>({})
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<string | null>(null)
  const [zoom, setZoom] = useState<{ src: string; label: string } | null>(null)
  // Escape closes the enlarged cover
  useEffect(() => { if (!zoom) return; const k = (e: KeyboardEvent) => { if (e.key === 'Escape') setZoom(null) }; window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k) }, [zoom])

  const load = useCallback(async () => {
    const r = await fetch(`/api/public/shorts-review/${encodeURIComponent(token)}`, { cache: 'no-store' }).catch(() => null)
    const j = r ? await r.json().catch(() => ({})) : {}
    if (r?.ok) setData(j as Data); else setErr((j as { error?: string }).error ?? 'This review link is not available.')
  }, [token])
  // eslint-disable-next-line react-hooks/set-state-in-effect -- initial load
  useEffect(() => { void load() }, [load])

  const open = !!data && data.round_status === 'pending' && data.my_status === 'pending'
  const answered = useMemo(() => (data?.clips ?? []).filter(c => { const a = ans[c.id]; return a?.decision && (!needsComment(a.decision) || a.comment.trim()) }).length, [ans, data])
  const total = data?.clips.length ?? 0

  async function submit() {
    if (!data) return
    setBusy(true); setMsg(null)
    const answers = data.clips.map(c => ({ short_id: c.id, decision: ans[c.id]?.decision, comment: ans[c.id]?.comment ?? null }))
    const r = await fetch(`/api/public/shorts-review/${encodeURIComponent(token)}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ answers }) }).catch(() => null)
    const j = r ? await r.json().catch(() => ({})) : {}
    setBusy(false)
    if (!r?.ok) { setMsg((j as { error?: string }).error ?? 'Could not submit. Please try again.'); return }
    await load()
  }

  if (err) return <div className="sr-shell"><style>{STYLES}</style><div className="sr-wrap"><div className="sr-card"><strong>Review not available</strong><div className="sr-sub">{err}</div></div></div></div>
  if (!data) return <div className="sr-shell"><style>{STYLES}</style><div className="sr-wrap"><div className="sr-sub">Loading…</div></div></div>

  const closedNote = data.my_status === 'submitted' ? 'You have submitted your answers — thank you.'
    : data.round_status === 'withdrawn' ? 'This review was replaced by a newer one. You will receive a new link.'
    : data.round_status !== 'pending' ? (data.layer === 'client' && data.resolved_by_name ? `${data.resolved_by_name} has already answered for your team.` : 'This review is closed.')
    : null
  // eslint-disable-next-line no-restricted-syntax -- caption highlight colour drawn over the VIDEO (the template default), not an app theme colour
  const accent = data.accent ?? '#29E9D7'

  return (
    <div className="sr-shell">
      <style>{STYLES}</style>
      <div className="sr-wrap">
        <div>
          <div className="sr-eyebrow">{data.layer === 'internal' ? 'Internal review' : 'Approval'} · Short clips · {data.event_name}</div>
          <h1 className="sr-h1">{data.session_title}</h1>
          <div className="sr-sub">Hello {data.recipient_name.split(' ')[0]} — please watch each of the {total} clip{total === 1 ? '' : 's'} below and check its captions and cover. Give each one an answer, then submit once at the bottom. {data.rule}</div>
        </div>
        {data.message && <div className="sr-banner">{data.message}</div>}
        {closedNote && <div className="sr-banner">{closedNote}</div>}

        {data.clips.map((c, i) => {
          const a = ans[c.id] ?? { decision: null, comment: '' }
          const set = (p: Partial<{ decision: Decision | null; comment: string }>) => setAns(x => ({ ...x, [c.id]: { ...a, ...p } }))
          const others = data.others.filter(o => o.answers[c.id])
          return (
            <div key={c.id} className="sr-card">
              <div className="sr-clip">
                <div>
                  {c.preview
                    ? <ShortPlayer src={c.preview} poster={c.cover_9x16} fmt="9x16" lines={c.captions} split={c.split} total={c.total} accent={accent} />
                    : <div className="sr-banner">{c.changed ? 'This clip was changed after the review was sent — you will get a new link for it.' : 'The video is not available right now.'}</div>}
                </div>
                <div style={{ display: 'grid', gap: 10, alignContent: 'start' }}>
                  <div className="sr-label">Clip {i + 1} of {total} · {dur(c.duration_s)}</div>
                  <div className="sr-title">{c.title}</div>
                  {c.summary && <div className="sr-sub">{c.summary}</div>}
                  {c.teaser && <div className="sr-sub"><b>Opens with:</b> “{c.teaser}”</div>}
                  {(c.cover_9x16 || c.cover_16x9) && <>
                    <div className="sr-label">Cover images (vertical 9:16 and wide 16:9) — click one to enlarge</div>
                    <div className="sr-covers">
                      {c.cover_9x16 && <img src={c.cover_9x16} alt="Cover 9:16" style={{ height: 150 }} onClick={() => setZoom({ src: c.cover_9x16!, label: 'Cover image · vertical 9:16' })} />}
                      {c.cover_16x9 && <img src={c.cover_16x9} alt="Cover 16:9" style={{ height: 84 }} onClick={() => setZoom({ src: c.cover_16x9!, label: 'Cover image · wide 16:9' })} />}
                    </div>
                  </>}
                  {others.length > 0 && <div className="sr-sub">{others.map(o => <div key={o.name}><b>{o.name}</b>: {DONE[o.answers[c.id].decision]}{o.answers[c.id].comment ? ` — “${o.answers[c.id].comment}”` : ''}</div>)}</div>}

                  {open && !c.changed ? (
                    <div style={{ display: 'grid', gap: 8 }}>
                      <div className="sr-label">Your answer</div>
                      <div className="sr-row">
                        {(Object.keys(LABEL) as Decision[]).map(d => (
                          <button key={d} type="button" className={`sr-btn ${a.decision === d ? (d === 'approved' || d === 'approved_with_comments' ? 'sr-on-ok' : d === 'rejected' ? 'sr-on-bad' : 'sr-on-warn') : ''}`} onClick={() => set({ decision: d })}>{LABEL[d]}</button>
                        ))}
                      </div>
                      {a.decision && (
                        <textarea className="sr-text" value={a.comment} onChange={e => set({ comment: e.target.value })}
                          placeholder={a.decision === 'changes_requested' ? 'What should change? You can mention a time, e.g. “0:32 – the caption should read …”.' : a.decision === 'approved_with_comments' ? 'Your comments (small things that don’t need another review).' : a.decision === 'rejected' ? 'Why not use this clip? (optional)' : 'A comment (optional).'} />
                      )}
                      {a.decision && needsComment(a.decision) && !a.comment.trim() && <div className="sr-sub" style={{ color: 'var(--amber)' }}>Please add a comment for this answer.</div>}
                    </div>
                  ) : c.mine ? (
                    <div className="sr-sub"><b>Your answer:</b> {DONE[c.mine.decision]}{c.mine.comment ? ` — “${c.mine.comment}”` : ''}</div>
                  ) : null}
                </div>
              </div>
            </div>
          )
        })}
        <div className="sr-sub">Please don’t forward this link — it is personal to you.{data.sent_by_name ? ` Sent by ${data.sent_by_name}.` : ''}</div>
      </div>

      {open && (
        <div className="sr-bar">
          <div className="sr-bar-in">
            <div style={{ flex: 1, fontSize: 14 }}><b>{answered} of {total}</b> clips answered{answered < total ? ' — answer every clip to submit.' : ' — ready to submit.'}</div>
            {msg && <div style={{ color: 'var(--red)', fontSize: 13.5 }}>{msg}</div>}
            <button className="sr-submit" disabled={busy || answered < total} onClick={() => void submit()}>{busy ? 'Submitting…' : 'Submit answers'}</button>
          </div>
        </div>
      )}
      {zoom && (
        <div className="sr-zoom" role="dialog" aria-label={zoom.label} onClick={() => setZoom(null)}>
          <div style={{ display: 'grid', gap: 10, justifyItems: 'center', maxHeight: '100%' }} onClick={e => e.stopPropagation()}>
            <div className="sr-zoom-bar">
              {zoom.label}
              <button type="button" onClick={() => setZoom(null)} aria-label="Close" className="sr-zoom-close">✕ Close (Esc)</button>
            </div>
            <img src={zoom.src} alt={zoom.label} style={{ maxHeight: 'calc(92vh - 50px)' }} />
          </div>
        </div>
      )}
    </div>
  )
}
