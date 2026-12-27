'use client'

/* eslint-disable @next/next/no-img-element -- covers and previews come from our own storage (signed links) */
/* eslint-disable no-restricted-syntax -- dark scrims/badges sit ON the video frame (black letterbox, white text), which must read the same in light and dark themes */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Badge, Button, Toast } from '@/app/components/ui'
import { editLine, fmtClock, lineText, type CapLine } from '@/app/lib/session-videos/shorts-logic'
import ShortPlayer, { type Fmt, type PlayerHandle } from './ShortPlayer'
import ShortsApproval, { clipBadge, STATE_LABEL, type Approval } from './ShortsApproval'
import ShortsProgress from './ShortsProgress'
import PublishPanel, { type PublishData } from './PublishPanel'
import TeaserChooser from './TeaserChooser'
import type { Draft } from '@/app/lib/session-videos/shorts-teasers'

/* A session's short clips, laid out like Opus Clip: a grid (or list) of clips with score/chronological sort and liked/disliked/edited
   filters; a clip opens in an editor with the low-res preview (captions drawn live), the exact caption text to correct, and the HD downloads.
   HD files are only made when someone downloads, and only if the captions changed since the last one — a quick caption pass, not a re-render. */

type Short = {
  id: string; rank: number; title: string; shortlisted: boolean; summary: string | null; first_comment?: string | null; why: string | null; score: number | null; start_s: number; duration_s: number
  status: 'queued' | 'rendering' | 'ready' | 'failed'; error: string | null; edited: boolean; feedback: 'like' | 'dislike' | null
  captions: CapLine[]; captions_rev: number; progress: string | null
  plan: { dur: { teaser: number; main: number; total: number }; split: Array<[number, number]>; trans: number; teaser: { a: number; b: number }; ranges: Array<{ a: number; b: number }> }
  preview: Record<Fmt, string | null>; cover: Record<Fmt, string | null>; cover_download: Record<Fmt, string | null>
  hd: Record<Fmt, { ready: boolean; exporting: boolean; error: string | null }>
  cover_text: { title: string; keyword: string }; cover_busy: boolean; cover_error: string | null
  text_findings?: { title: Finding[]; summary: Finding[] }
  tags?: { vert: Array<{ name: string; role: string; t: number }>; wide: Array<{ name: string; role: string; t: number }>; off: string[] }
}
type Finding = { rule_key: string; severity: 'error' | 'warning' | 'info'; message: string; match: string; suggested_fix?: string }
type Data = { draft?: Draft | null; approval: Approval; publish: PublishData; status: string | null; error: string | null; not_ready: string | null; plan_job: { status: string; error: string | null; created_at?: string; started_at?: string | null; log: Array<{ at: string; line: string }> } | null; style: { accent: string; panel: string }; template_saved?: boolean; shorts: Short[] }

const dur = (s: number) => `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, '0')}`
const iconBtn: React.CSSProperties = { background: 'none', border: '1px solid var(--border-light)', borderRadius: 8, padding: '6px 9px', cursor: 'pointer', color: 'var(--ink2)', fontSize: 13, fontFamily: 'inherit' }

export default function ShortsBoard({ eventId, videoId }: { eventId: string; videoId: string }) {
  const [data, setData] = useState<Data | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [msg, setMsg] = useState<{ text: string; ok: boolean } | null>(null)
  const [view, setView] = useState<'grid' | 'list'>('grid')
  const [sort, setSort] = useState<'score' | 'time'>('score')
  const [filter, setFilter] = useState<Set<'like' | 'dislike' | 'edited' | 'shortlisted' | 'approved'>>(new Set())
  const [openId, setOpenId] = useState<string | null>(null)
  const [confirmRegen, setConfirmRegen] = useState(false)
  const [busy, setBusy] = useState(false)
  const pending = useRef<Map<string, Fmt>>(new Map())
  const links = useRef<Map<string, { url: string; at: number }>>(new Map())   // HD downloads waiting for their caption pass

  const api = useCallback(async (body: Record<string, unknown>) => {
    const r = await fetch(`/api/events/session-videos/${videoId}/shorts`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ event_id: eventId, ...body }) })
    const j = await r.json().catch(() => ({})) as Record<string, unknown>
    if (!r.ok) throw new Error((j.error as string) ?? 'Request failed.')
    return j
  }, [eventId, videoId])
  const load = useCallback(async () => {
    const r = await fetch(`/api/events/session-videos/${videoId}/shorts?event_id=${eventId}`)
    const j = await r.json().catch(() => ({})) as Data & { error?: string }
    if (!r.ok) { setErr(j.error ?? 'Could not load the shorts.'); return }
    // Keep each file's signed link while it is the same file: a fresh link every poll made a playing preview reload and stall.
    // Links last an hour; one is renewed after 40 minutes.
    const keep = (u: string | null) => {
      if (!u) return u
      const path = u.split('?')[0], had = links.current.get(path)
      if (had && Date.now() - had.at < 40 * 60_000) return had.url
      links.current.set(path, { url: u, at: Date.now() }); return u
    }
    const both = (r: Record<Fmt, string | null>) => ({ '9x16': keep(r['9x16']), '16x9': keep(r['16x9']) })
    setErr(null); setData({ ...j, shorts: j.shorts.map(x => ({ ...x, preview: both(x.preview), cover: both(x.cover), cover_download: both(x.cover_download) })) })
  }, [eventId, videoId])
  // eslint-disable-next-line react-hooks/set-state-in-effect -- fetch on mount
  useEffect(() => { void load() }, [load])

  const working = !!data && (['queued', 'planning'].includes(data.status ?? '') || data.shorts.some(s => s.status === 'queued' || s.status === 'rendering' || s.hd['9x16'].exporting || s.hd['16x9'].exporting || s.cover_busy)) || Object.values(data?.publish?.publications ?? {}).flat().some(p => p.status === 'preparing' || p.status === 'queued')
  useEffect(() => { if (!working) return; const t = setInterval(() => void load(), 5000); return () => clearInterval(t) }, [working, load])

  const download = useCallback(async (s: Short, f: Fmt) => {
    try {
      const j = await api({ action: 'export', short_id: s.id, format: f })
      if (j.ready && typeof j.url === 'string') { window.location.href = j.url; pending.current.delete(`${s.id}|${f}`) }
      else { pending.current.set(`${s.id}|${f}`, f); setMsg({ text: 'Making the HD file with the current captions — about a minute. It downloads by itself when ready.', ok: true }); void load() }
    } catch (e) { setMsg({ text: e instanceof Error ? e.message : 'Download failed.', ok: false }) }
  }, [api, load])
  // a waiting HD download finished → fetch its link and download
  useEffect(() => {
    if (!data) return
    for (const [k, f] of pending.current) {
      const s = data.shorts.find(x => x.id === k.split('|')[0]); if (!s) { pending.current.delete(k); continue }
      if (s.hd[f].ready) { pending.current.delete(k); void download(s, f) }
      else if (s.hd[f].error) { pending.current.delete(k); setMsg({ text: `HD file failed: ${s.hd[f].error}`, ok: false }) }
    }
  }, [data, download])

  async function generate() {
    setBusy(true); setConfirmRegen(false)
    try { await api({ action: 'generate' }); await load() } catch (e) { setMsg({ text: e instanceof Error ? e.message : 'Could not start.', ok: false }) } finally { setBusy(false) }
  }
  /** Shortlist shows at once (the old way waited for the save AND a full reload of the board — 2–3 s); a failed save puts it back. */
  function shortlist(s: Short, on: boolean) {
    const set = (v: boolean) => setData(d => (d ? { ...d, shorts: d.shorts.map(x => (x.id === s.id ? { ...x, shortlisted: v } : x)) } : d))
    set(on)
    api({ action: 'shortlist', short_id: s.id, on }).catch(e => { set(!on); setMsg({ text: e instanceof Error ? e.message : 'Could not save the shortlist.', ok: false }) })
  }
  async function patch(s: Short, body: Record<string, unknown>) {
    const j = await api({ action: 'update', short_id: s.id, ...body })
    const out = j.short as Partial<Short>
    setData(d => (d ? { ...d, shorts: d.shorts.map(x => (x.id === s.id ? { ...x, ...out, hd: out.captions_rev !== undefined && out.captions_rev !== x.captions_rev ? { '9x16': { ...x.hd['9x16'], ready: false }, '16x9': { ...x.hd['16x9'], ready: false } } : x.hd } : x)) } : d))
  }

  const shown = useMemo(() => {
    let list = (data?.shorts ?? []).filter(s => s.status === 'ready' || s.status === 'failed')
    if (filter.size) list = list.filter(s => (filter.has('like') && s.feedback === 'like') || (filter.has('dislike') && s.feedback === 'dislike') || (filter.has('edited') && s.edited) || (filter.has('shortlisted') && s.shortlisted) || (filter.has('approved') && !!data?.approval.clips[s.id]?.approved))
    return list.sort((a, b) => (sort === 'score' ? (b.score ?? 0) - (a.score ?? 0) || a.rank - b.rank : a.start_s - b.start_s))
  }, [data, filter, sort])
  const open = data?.shorts.find(s => s.id === openId) ?? null

  if (err) return <div style={{ color: 'var(--red)', fontSize: 13 }}>{err}</div>
  if (!data) return <div style={{ color: 'var(--ink3)', fontSize: 13 }}>Loading…</div>
  const planning = ['queued', 'planning'].includes(data.status ?? '')
  const renderingAny = data.shorts.some(s => s.status === 'queued' || s.status === 'rendering')
  const roundsOut = (['internal', 'client'] as const).filter(l => data.approval.layers[l].round?.status === 'pending')
  const lose = {
    edited: data.shorts.filter(s => s.edited).length, shortlisted: data.shorts.filter(s => s.shortlisted).length,
    approved: data.shorts.filter(s => data.approval.clips[s.id]?.approved).length, hd: data.shorts.filter(s => s.hd['9x16'].ready || s.hd['16x9'].ready).length,
  }
  async function cancelGenerate() {
    try { const j = await api({ action: 'cancel_generate' }); setMsg({ text: j.stopped_renders ? `Stopped. ${j.stopped_renders} clip(s) not rendered — use Retry on each if you want them.` : 'Stopped. Your shorts are as they were.', ok: true }); await load() }
    catch (e) { setMsg({ text: e instanceof Error ? e.message : 'Could not cancel.', ok: false }) }
  }
  const accent = data.style.accent

  return (
    <div style={{ display: 'grid', gap: 14 }}>
      {data.template_saved === false && (
        <div role="alert" style={{ padding: '10px 14px', borderRadius: 10, border: '1.5px solid var(--amber)', background: 'var(--card)', fontSize: 13, color: 'var(--ink)', lineHeight: 1.55 }}>
          <strong>No Shorts template saved for this event.</strong> Shorts will use the built-in default look (dark teal panels and name tags, teal highlight, no logo or music), which is not this event&apos;s brand.{' '}
          <a href={`/admin/events/${eventId}/creative-templates/admin?tab=shorts`} style={{ color: 'var(--teal)', fontWeight: 700 }}>Set up the Shorts template first</a>.
        </div>
      )}
      {data.status === 'teasers' && data.draft && <TeaserChooser draft={data.draft} hasShorts={data.shorts.length > 0} api={api} onDone={load} onError={t => setMsg({ text: t, ok: false })} />}
      {(planning || renderingAny) && <ShortsProgress planning={planning} planJob={data.plan_job} shorts={planning ? [] : data.shorts} onCancel={cancelGenerate} />}
      {/* header: generate / status */}
      {!planning && data.status !== 'teasers' && <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap', padding: '12px 14px', border: '1px solid var(--border-light)', borderRadius: 12, background: 'var(--card)' }}>
        <div style={{ flex: 1, minWidth: 240 }}>
          {data.status === 'failed' ? <>
            <div style={{ fontSize: 13.5, fontWeight: 700, color: 'var(--red)' }}>Finding the shorts failed</div>
            <div style={{ fontSize: 12, color: 'var(--ink3)' }}>{data.error}</div>
          </> : data.shorts.length ? <>
            <div style={{ fontSize: 13.5, fontWeight: 700, color: 'var(--ink)' }}>{data.shorts.length} short{data.shorts.length === 1 ? '' : 's'}</div>
            <div style={{ fontSize: 12, color: 'var(--ink3)' }}>Open a clip to check it and correct the captions. Previews are low-res for speed; downloads are full HD.</div>
          </> : <>
            <div style={{ fontSize: 13.5, fontWeight: 700, color: 'var(--ink)' }}>No shorts yet</div>
            <div style={{ fontSize: 12, color: 'var(--ink3)' }}>{data.not_ready ?? 'The AI picks the best complete moments, writes a hook title, chooses a teaser and frames the speaker for vertical video.'}</div>
          </>}
        </div>
        {data.shorts.length
          ? <Button variant="ghost" disabled={busy || !!data.not_ready || renderingAny || confirmRegen} onClick={() => setConfirmRegen(true)}>Regenerate shorts</Button>
          : <Button variant="teal" disabled={busy || !!data.not_ready} onClick={() => void generate()}>{busy ? 'Starting…' : 'Generate shorts'}</Button>}
        {confirmRegen && (
          <div style={{ flexBasis: '100%', display: 'grid', gap: 8, padding: '12px 14px', borderRadius: 10, border: '1px solid var(--amber, var(--border))', background: 'var(--surface)' }}>
            <div style={{ fontSize: 14, fontWeight: 800, color: 'var(--ink)' }}>Regenerate? The current {data.shorts.length} short{data.shorts.length === 1 ? '' : 's'} will be discarded.</div>
            <ul style={{ margin: 0, paddingLeft: 18, fontSize: 12.5, color: 'var(--ink2)', lineHeight: 1.6 }}>
              <li>The AI picks the clips again from scratch — you may get different moments, titles and teasers.</li>
              <li>Everything on the current clips goes: {[lose.edited && `caption/cover edits on ${lose.edited}`, lose.shortlisted && `${lose.shortlisted} shortlisted`, lose.approved && `${lose.approved} approved`, lose.hd && `HD files on ${lose.hd}`].filter(Boolean).join(', ') || 'previews, covers and descriptions'}.</li>
              {roundsOut.length > 0 && <li style={{ color: 'var(--red)' }}>The {roundsOut.join(' and ')} review that is out now will be withdrawn — reviewers&rsquo; links stop working.</li>}
              <li>The current clips stay on this page until the new ones are planned (about 10 minutes); you can cancel until then and keep them.</li>
            </ul>
            <div style={{ display: 'flex', gap: 8 }}>
              <Button variant="red" disabled={busy} onClick={() => void generate()}>{busy ? 'Starting…' : 'Discard and regenerate'}</Button>
              <Button variant="ghost" onClick={() => setConfirmRegen(false)}>Keep the current shorts</Button>
            </div>
          </div>
        )}
      </div>}

      {data.shorts.length > 0 && (
        <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
          <div style={{ display: 'flex', border: '1px solid var(--border-light)', borderRadius: 8, overflow: 'hidden' }}>
            {(['grid', 'list'] as const).map(v => <button key={v} type="button" onClick={() => setView(v)} style={{ ...iconBtn, border: 'none', borderRadius: 0, background: view === v ? 'var(--surface)' : 'none', fontWeight: view === v ? 700 : 400 }}>{v === 'grid' ? '▦ Grid' : '☰ List'}</button>)}
          </div>
          <span style={{ flex: 1 }} />
          {(['shortlisted', 'approved', 'like', 'dislike', 'edited'] as const).map(k => (
            <button key={k} type="button" onClick={() => setFilter(f => { const n = new Set(f); if (n.has(k)) n.delete(k); else n.add(k); return n })}
              style={{ ...iconBtn, borderColor: filter.has(k) ? 'var(--teal-mid)' : 'var(--border-light)', fontWeight: filter.has(k) ? 700 : 400 }}>{k === 'shortlisted' ? '★ Shortlisted' : k === 'approved' ? '✓ Approved' : k === 'like' ? '♥ Liked' : k === 'dislike' ? '👎 Disliked' : '✎ Edited'}</button>
          ))}
          <select value={sort} onChange={e => setSort(e.target.value as 'score' | 'time')} style={{ ...iconBtn, padding: '6px 8px' }}>
            <option value="score">Sort: best first</option><option value="time">Sort: order in the session</option>
          </select>
        </div>
      )}

      {data.shorts.some(s => s.shortlisted) && <ShortsApproval a={data.approval} shortlisted={data.shorts.filter(s => s.shortlisted).length} act={async b => { const j = await api(b); await load(); return j }} />}

      {view === 'grid' ? (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(210px, 1fr))', gap: 18 }}>
          {shown.map(s => <Card key={s.id} s={s} accent={accent} badge={clipBadge(data.approval.clips[s.id])} onShortlist={on => shortlist(s, on)} onOpen={() => setOpenId(s.id)} onDownload={f => void download(s, f)} onFeedback={fb => void patch(s, { feedback: fb })} onRetry={() => void api({ action: 'retry', short_id: s.id }).then(load)} />)}
        </div>
      ) : (
        <div style={{ display: 'grid', gap: 18 }}>
          {shown.map(s => <Row key={s.id} s={s} accent={accent} badge={clipBadge(data.approval.clips[s.id])} onShortlist={on => shortlist(s, on)} onOpen={() => setOpenId(s.id)} onDownload={f => void download(s, f)} onFeedback={fb => void patch(s, { feedback: fb })} />)}
        </div>
      )}
      {filter.size > 0 && shown.length === 0 && <div style={{ fontSize: 13, color: 'var(--ink3)' }}>No clips match the filter.</div>}

      {open && <Editor key={open.id} s={open} accent={accent} review={data.approval.clips[open.id]} publish={data.publish} api={api} reload={load} notify={(text, ok) => setMsg({ text, ok })} onClose={() => setOpenId(null)} onSave={body => patch(open, body)} onDownload={f => void download(open, f)}
        onRewrite={async () => { const j = await api({ action: 'rewrite_text', short_id: open.id }); const out = j.short as Partial<Short>; setData(d => (d ? { ...d, shorts: d.shorts.map(x => (x.id === open.id ? { ...x, ...out } : x)) } : d)); return { title: out.title ?? open.title, summary: out.summary ?? '', first_comment: out.first_comment ?? '' } }}
        onTags={async off => { try { await api({ action: 'tags', short_id: open.id, off }); setOpenId(null); setMsg({ text: 'Rendering the clip again without those tags. It appears in the list when it is done.', ok: true }); await load() } catch (e) { setMsg({ text: e instanceof Error ? e.message : 'Could not start the render.', ok: false }) } }}
        onCover={async (title, keyword) => { await api({ action: 'cover', short_id: open.id, cover_title: title, cover_keyword: keyword }); await load() }} />}
      <Toast message={msg?.text ?? null} type={msg?.ok ? 'success' : 'error'} onClose={() => setMsg(null)} />
    </div>
  )
}

function Status({ s }: { s: Short }) {
  if (s.status === 'ready') return null
  return (
    <div style={{ position: 'absolute', inset: 0, background: 'rgba(0,0,0,0.55)', color: '#fff', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 6, padding: 12, textAlign: 'center', fontSize: 12.5 }}>
      {s.status === 'failed' ? <><b>Render failed</b><span style={{ opacity: 0.85 }}>{(s.error ?? '').slice(0, 140)}</span></> : <><b>{s.status === 'queued' ? 'Waiting to render' : 'Rendering…'}</b><span style={{ opacity: 0.85 }}>{s.progress ?? ''}</span></>}
    </div>
  )
}
function Feedback({ s, onFeedback }: { s: Short; onFeedback: (fb: 'like' | 'dislike' | null) => void }) {
  return (
    <span style={{ display: 'flex', gap: 4 }}>
      <button type="button" title="Like" onClick={() => onFeedback(s.feedback === 'like' ? null : 'like')} style={{ ...iconBtn, padding: '4px 8px', color: s.feedback === 'like' ? 'var(--red)' : 'var(--ink3)' }}>{s.feedback === 'like' ? '♥' : '♡'}</button>
      <button type="button" title="Dislike" onClick={() => onFeedback(s.feedback === 'dislike' ? null : 'dislike')} style={{ ...iconBtn, padding: '4px 8px', opacity: s.feedback === 'dislike' ? 1 : 0.55 }}>👎</button>
    </span>
  )
}
function DownloadMenu({ s, onDownload }: { s: Short; onDownload: (f: Fmt) => void }) {
  const [open, setOpen] = useState(false)
  const busy = s.hd['9x16'].exporting || s.hd['16x9'].exporting
  return (
    <span style={{ position: 'relative' }}>
      <button type="button" disabled={s.status !== 'ready'} title="Download" onClick={() => setOpen(o => !o)} style={{ ...iconBtn, opacity: s.status === 'ready' ? 1 : 0.4 }}>{busy ? '⏳' : '⬇'} Download</button>
      {open && (
        <div onMouseLeave={() => setOpen(false)} style={{ position: 'absolute', zIndex: 20, top: '110%', left: 0, minWidth: 210, background: 'var(--card)', border: '1px solid var(--border)', borderRadius: 10, boxShadow: 'var(--shadow-md)', padding: 6, display: 'grid' }}>
          {(['9x16', '16x9'] as Fmt[]).map(f => (
            <button key={f} type="button" disabled={s.hd[f].exporting} onClick={() => { setOpen(false); onDownload(f) }} style={{ ...iconBtn, border: 'none', textAlign: 'left' }}>
              {s.hd[f].exporting ? `Preparing HD ${f === '9x16' ? 'vertical' : 'wide'}…` : `HD video — ${f === '9x16' ? 'vertical 9:16' : 'wide 16:9'}`}
            </button>
          ))}
        </div>
      )}
    </span>
  )
}
type BadgeT = { label: string; color: 'teal' | 'amber' | 'red' | 'grey' } | null
function Shortlist({ s, onShortlist }: { s: Short; onShortlist: (on: boolean) => void }) {
  return <button type="button" title={s.shortlisted ? 'Remove from the shortlist' : 'Add to the shortlist for approval'} disabled={s.status !== 'ready'} onClick={() => onShortlist(!s.shortlisted)}
    style={{ ...iconBtn, color: s.shortlisted ? 'var(--amber)' : 'var(--ink2)', fontWeight: s.shortlisted ? 700 : 400, opacity: s.status === 'ready' ? 1 : 0.4 }}>{s.shortlisted ? '★ Shortlisted' : '☆ Shortlist'}</button>
}
function Card({ s, accent, badge, onShortlist, onOpen, onDownload, onFeedback, onRetry }: { s: Short; accent: string; badge: BadgeT; onShortlist: (on: boolean) => void; onOpen: () => void; onDownload: (f: Fmt) => void; onFeedback: (fb: 'like' | 'dislike' | null) => void; onRetry: () => void }) {
  const [hover, setHover] = useState(false)
  return (
    <div style={{ display: 'grid', gap: 8 }}>
      <div onMouseEnter={() => setHover(true)} onMouseLeave={() => setHover(false)} onClick={() => s.status === 'ready' && onOpen()} style={{ position: 'relative', cursor: s.status === 'ready' ? 'pointer' : 'default' }}>
        {hover && s.status === 'ready' && s.preview['9x16']
          ? <ShortPlayer src={s.preview['9x16']} fmt="9x16" lines={s.captions} split={s.plan.split} total={s.plan.dur.total} accent={accent} autoPlay muted controls={false} />
          : <div style={{ aspectRatio: '9 / 16', borderRadius: 10, overflow: 'hidden', background: '#111' }}>{s.cover['9x16'] && <img src={s.cover['9x16']} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />}</div>}
        <span style={{ position: 'absolute', right: 8, bottom: 8, background: 'rgba(0,0,0,0.7)', color: '#fff', fontSize: 11.5, padding: '2px 7px', borderRadius: 6 }}>{dur(s.duration_s)}</span>
        {s.score != null && <span style={{ position: 'absolute', left: 8, bottom: 8, background: 'rgba(0,0,0,0.7)', color: '#fff', fontSize: 11.5, padding: '2px 7px', borderRadius: 6 }}>{s.score}/10</span>}
        <Status s={s} />
      </div>
      <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
        <DownloadMenu s={s} onDownload={onDownload} />
        <button type="button" disabled={s.status !== 'ready'} onClick={onOpen} style={{ ...iconBtn, opacity: s.status === 'ready' ? 1 : 0.4 }}>✎ Edit</button>
        {s.status === 'failed' && <button type="button" onClick={onRetry} style={iconBtn}>↻ Retry</button>}
        <span style={{ flex: 1 }} />
        <Feedback s={s} onFeedback={onFeedback} />
      </div>
      <div><Shortlist s={s} onShortlist={onShortlist} /></div>
      <div style={{ fontSize: 14, fontWeight: 700, color: 'var(--ink)', lineHeight: 1.35 }}>{s.title}{badge && <span style={{ marginLeft: 6 }}><Badge color={badge.color}>{badge.label}</Badge></span>}{s.edited && <span style={{ marginLeft: 6 }}><Badge color="grey">Edited</Badge></span>}</div>
    </div>
  )
}
function Row({ s, accent, badge, onShortlist, onOpen, onDownload, onFeedback }: { s: Short; accent: string; badge: BadgeT; onShortlist: (on: boolean) => void; onOpen: () => void; onDownload: (f: Fmt) => void; onFeedback: (fb: 'like' | 'dislike' | null) => void }) {
  const teaser = s.captions.filter(l => l.part === 'teaser').map(lineText).join(' ')
  return (
    <div style={{ display: 'grid', gridTemplateColumns: 'minmax(200px, 260px) 1fr auto', gap: 18, padding: 14, border: '1px solid var(--border-light)', borderRadius: 12, background: 'var(--card)', alignItems: 'start' }}>
      <div style={{ position: 'relative' }}>
        {s.status === 'ready' ? <ShortPlayer src={s.preview['9x16']} poster={s.cover['9x16']} fmt="9x16" lines={s.captions} split={s.plan.split} total={s.plan.dur.total} accent={accent} /> : <div style={{ aspectRatio: '9 / 16', background: '#111', borderRadius: 10 }} />}
        <Status s={s} />
      </div>
      <div style={{ display: 'grid', gap: 8, alignContent: 'start', minWidth: 0 }}>
        <div style={{ fontSize: 15, fontWeight: 800, color: 'var(--ink)' }}>{s.title} {s.score != null && <span style={{ fontWeight: 500, color: 'var(--ink3)', fontSize: 12.5 }}>· {s.score}/10 · {dur(s.duration_s)}</span>} {badge && <Badge color={badge.color}>{badge.label}</Badge>}</div>
        {s.summary && <div style={{ fontSize: 13, color: 'var(--ink2)', lineHeight: 1.55 }}>{s.summary}</div>}
        {teaser && <div style={{ fontSize: 12.5, color: 'var(--ink3)' }}><b>Teaser:</b> “{teaser}”</div>}
        <div style={{ display: 'grid', gap: 6, maxHeight: 260, overflowY: 'auto', fontSize: 12.5, color: 'var(--ink2)', lineHeight: 1.55 }}>
          {s.plan.ranges.map((r, i) => {
            const off = s.plan.dur.teaser + s.plan.trans + s.plan.ranges.slice(0, i).reduce((n, x) => n + x.b - x.a, 0)
            const text = s.captions.filter(l => l.part === 'main' && l.words[0] && l.words[0].a >= off - 0.05 && l.words[0].a < off + (r.b - r.a)).map(lineText).join(' ')
            return <div key={i}><span style={{ color: 'var(--ink4)', fontVariantNumeric: 'tabular-nums' }}>[{fmtClock(r.a)}–{fmtClock(r.b)}]</span> {text}</div>
          })}
        </div>
      </div>
      <div style={{ display: 'grid', gap: 8, justifyItems: 'start' }}>
        <DownloadMenu s={s} onDownload={onDownload} />
        <button type="button" disabled={s.status !== 'ready'} onClick={onOpen} style={iconBtn}>✎ Edit captions</button>
        <Shortlist s={s} onShortlist={onShortlist} />
        <Feedback s={s} onFeedback={onFeedback} />
      </div>
    </div>
  )
}

/* The clip editor: preview (captions live) + the exact caption text, line by line. Edits save as you type; the HD file is only re-made
   when someone downloads, and then only the captions are burned in again. */
function Editor({ s, accent, review, publish, api, reload, notify, onClose, onSave, onDownload, onCover, onRewrite, onTags }: { onTags: (off: string[]) => Promise<void>; s: Short; accent: string; review: Approval['clips'][string] | undefined; publish: PublishData; api: (b: Record<string, unknown>) => Promise<Record<string, unknown>>; reload: () => Promise<void> | void; notify: (text: string, ok: boolean) => void; onClose: () => void; onSave: (body: Record<string, unknown>) => Promise<void>; onDownload: (f: Fmt) => void; onCover: (title: string, keyword: string) => Promise<void>; onRewrite: () => Promise<{ title: string; summary: string; first_comment: string }> }) {
  const [coverOpen, setCoverOpen] = useState(false)
  const [fmt, setFmt] = useState<Fmt>('9x16')
  const [title, setTitle] = useState(s.title)
  const [summary, setSummary] = useState(s.summary ?? '')
  const [firstComment, setFirstComment] = useState(s.first_comment ?? '')
  const [rewriting, setRewriting] = useState(false)
  const [tagOff, setTagOff] = useState<string[]>(s.tags?.off ?? [])
  const [tagBusy, setTagBusy] = useState(false)
  const [texts, setTexts] = useState<Record<string, string>>(() => Object.fromEntries(s.captions.map(l => [l.id, lineText(l)])))
  const [saveState, setSaveState] = useState<'saved' | 'saving' | 'unsaved' | 'error'>('saved')
  const [now, setNow] = useState(0)
  const player = useRef<PlayerHandle>(null)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const activeRef = useRef<HTMLDivElement>(null)

  // live preview: re-time edited lines in the browser exactly as the server will (editLine)
  const lines = useMemo(() => s.captions.map(l => (texts[l.id] !== undefined && texts[l.id] !== lineText(l) ? editLine(l, texts[l.id]) : l)), [texts, s.captions])

  function queueSave(nextTexts: Record<string, string>, nextTitle: string, nextSummary: string = summary, nextComment: string = firstComment) {
    setSaveState('unsaved')
    if (timer.current) clearTimeout(timer.current)
    timer.current = setTimeout(() => {
      setSaveState('saving')
      onSave({ title: nextTitle, summary: nextSummary, first_comment: nextComment, captions: Object.entries(nextTexts).map(([id, text]) => ({ id, text })) }).then(() => setSaveState('saved')).catch(() => setSaveState('error'))
    }, 900)
  }
  async function rewrite() {
    setRewriting(true)
    try { const r = await onRewrite(); setSummary(r.summary); setTitle(r.title); if (r.first_comment) setFirstComment(r.first_comment) } catch { setSaveState('error') } finally { setRewriting(false) }
  }
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current) }, [])
  // Escape closes the cover popup first (if open), then the editor
  useEffect(() => { const k = (e: KeyboardEvent) => { if (e.key === 'Escape') { if (coverOpen) setCoverOpen(false); else onClose() } }; window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k) }, [onClose, coverOpen])

  const activeId = lines.find(l => l.words.length && now >= l.words[0].a - 0.05 && now <= l.words[l.words.length - 1].b + 0.3)?.id
  useEffect(() => { if (/^(TEXTAREA|INPUT)$/.test(document.activeElement?.tagName ?? '')) return; activeRef.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }) }, [activeId])   // not while the producer is typing (the column is one scroll now)
  const vert = fmt === '9x16'

  return (
    <div role="dialog" aria-label={`Edit ${s.title}`} style={{ position: 'fixed', inset: 0, zIndex: 1000, background: 'rgba(0,0,0,0.6)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 20 }} onClick={onClose}>
      <div onClick={e => e.stopPropagation()} style={{ background: 'var(--card)', borderRadius: 14, width: 'min(1480px, 100%)', maxHeight: '94vh', display: 'grid', gridTemplateColumns: vert ? 'minmax(190px, 260px) minmax(240px, 340px) minmax(380px, 1fr)' : 'minmax(220px, 300px) minmax(360px, 520px) minmax(360px, 1fr)', gap: 18, padding: 18, overflow: 'hidden' }}>
        <div style={{ display: 'grid', gap: 8, alignContent: 'start' }}>
          <div style={{ display: 'flex', alignItems: 'center', minHeight: 26 }}><span style={{ fontSize: 11, fontWeight: 700, letterSpacing: 0.4, color: 'var(--ink3)' }}>COVER {vert ? '9:16' : '16:9'}</span></div>
          <button type="button" onClick={() => setCoverOpen(true)} title="Open the cover to see it larger and change its text" style={{ display: 'block', background: '#000', border: '1px solid var(--border-light)', borderRadius: 10, padding: 0, cursor: 'zoom-in', position: 'relative', overflow: 'hidden', aspectRatio: vert ? '9 / 16' : '16 / 9', width: '100%' }}>
            {s.cover[fmt] ? <img src={s.cover[fmt]!} alt={`Cover ${fmt}`} style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }} />
              : <span style={{ color: '#aaa', fontSize: 13 }}>No cover yet</span>}
            {s.cover_busy && <span style={{ position: 'absolute', inset: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'rgba(0,0,0,0.5)', color: '#fff', fontSize: 13, fontWeight: 700 }}>Redrawing…</span>}
          </button>
          <Button variant="ghost" onClick={() => setCoverOpen(true)}>Enlarge / edit cover text</Button>
        </div>

        <div style={{ display: 'grid', gap: 8, alignContent: 'start' }}>
          <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
            <span style={{ fontSize: 11, fontWeight: 700, letterSpacing: 0.4, color: 'var(--ink3)' }}>LOW-RES PREVIEW</span>
            <span style={{ flex: 1 }} />
            {(['9x16', '16x9'] as Fmt[]).map(f => <button key={f} type="button" onClick={() => setFmt(f)} style={{ ...iconBtn, padding: '3px 9px', fontSize: 12, borderColor: fmt === f ? 'var(--teal-mid)' : 'var(--border-light)', fontWeight: fmt === f ? 700 : 400 }}>{f === '9x16' ? '9:16' : '16:9'}</button>)}
          </div>
          <ShortPlayer key={fmt} ref={player} src={s.preview[fmt]} poster={s.cover[fmt]} fmt={fmt} lines={lines} split={vert ? s.plan.split : []} total={s.plan.dur.total} accent={accent} onTime={setNow} style={{ maxHeight: '72vh' }} />
          <div style={{ fontSize: 11.5, color: 'var(--ink4)', lineHeight: 1.5 }}>Captions here are drawn live, exactly as they will be burned into the HD file — your corrections show straight away.</div>
        </div>

        <div style={{ display: 'grid', gridTemplateRows: 'auto minmax(0, 1fr) auto', gap: 10, minHeight: 0, maxHeight: 'calc(94vh - 36px)' }}>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
            <input value={title} onChange={e => { setTitle(e.target.value); queueSave(texts, e.target.value) }} aria-label="Title"
              style={{ flex: 1, fontSize: 16, fontWeight: 800, color: 'var(--ink)', border: '1px solid transparent', borderRadius: 8, padding: '6px 8px', background: 'var(--surface)', fontFamily: 'inherit' }} />
            <span style={{ fontSize: 12, color: saveState === 'error' ? 'var(--red)' : 'var(--ink3)', width: 90, textAlign: 'right' }}>{saveState === 'saved' ? 'All saved' : saveState === 'saving' ? 'Saving…' : saveState === 'error' ? 'Not saved!' : 'Editing…'}</span>
            <Button variant="ghost" onClick={onClose}>Close</Button>
          </div>
          {/* everything between the title and the download buttons scrolls as ONE column (title stays on top, downloads stay at the bottom) */}
          <div style={{ overflowY: 'auto', display: 'grid', gap: 10, alignContent: 'start', minHeight: 0, paddingRight: 6 }}>
          <div style={{ display: 'grid', gap: 4 }}>
            <Findings list={s.text_findings?.title} />
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <span style={{ fontSize: 11, fontWeight: 700, letterSpacing: 0.4, color: 'var(--ink3)', flex: 1 }}>POST DESCRIPTION — the text posted with the clip</span>
              <button type="button" disabled={rewriting} onClick={() => void rewrite()} style={{ ...iconBtn, padding: '3px 9px', fontSize: 12 }}>{rewriting ? 'Rewriting…' : '↻ Rewrite with AI'}</button>
            </div>
            <textarea value={summary} rows={4} aria-label="Post description" placeholder="What the clip is about, who is speaking and where."
              onChange={e => { setSummary(e.target.value); queueSave(texts, title, e.target.value) }}
              style={{ width: '100%', resize: 'vertical', fontSize: 13.5, lineHeight: 1.5, color: 'var(--ink)', border: '1px solid var(--border-light)', borderRadius: 8, padding: '7px 9px', background: 'var(--surface)', fontFamily: 'inherit' }} />
            <div style={{ display: 'flex', gap: 8, fontSize: 11.5, color: 'var(--ink4)' }}><span style={{ flex: 1 }}>Written to the event&rsquo;s style guide and checked against its rules. The captions are the speaker&rsquo;s own words and are not checked.</span><span style={{ fontVariantNumeric: 'tabular-nums' }}>{summary.length} chars</span></div>
            <Findings list={s.text_findings?.summary} />
            <div style={{ fontSize: 11, fontWeight: 700, letterSpacing: 0.4, color: 'var(--ink3)', marginTop: 6 }}>FIRST COMMENT — posted under the YouTube Short, with the link to the full session</div>
            <textarea value={firstComment} rows={3} aria-label="First comment" placeholder="Generated with the description. Add a link to the full session if it is not uploaded yet."
              onChange={e => { setFirstComment(e.target.value); queueSave(texts, title, summary, e.target.value) }}
              style={{ width: '100%', resize: 'vertical', fontSize: 13.5, lineHeight: 1.5, color: 'var(--ink)', border: '1px solid var(--border-light)', borderRadius: 8, padding: '7px 9px', background: 'var(--surface)', fontFamily: 'inherit' }} />
          </div>
          <div style={{ display: 'grid', gap: 4 }}>
            {review && (['internal', 'client'] as const).map(l => review[l].comments.length > 0 || review[l].state !== 'none' ? (
              <div key={l} style={{ fontSize: 12.5, color: 'var(--ink2)', background: 'var(--surface)', borderRadius: 8, padding: '6px 9px' }}>
                <b>{l === 'internal' ? 'Internal' : 'Client'}: {STATE_LABEL[review[l].state]}</b>
                {review[l].comments.map((c, i) => <div key={i}>{c.name} — {STATE_LABEL[c.decision]}{c.comment ? `: “${c.comment}”` : ''}</div>)}
              </div>
            ) : null)}
          </div>
          <PublishPanel shortId={s.id} title={title} summary={summary} approved={!!review?.approved} hd={{ '9x16': s.hd['9x16'].ready, '16x9': s.hd['16x9'].ready }} data={publish} api={api} onChanged={reload} onMsg={notify} />
          {(() => {
            // name tags: switch a person's tag off if it is on the wrong person; the clip is then rendered again
            const people = [...new Map([...(s.tags?.vert ?? []), ...(s.tags?.wide ?? [])].map(x => [x.name.toLowerCase(), x])).values()]
            if (!people.length) return null
            const changed = JSON.stringify([...tagOff].sort()) !== JSON.stringify([...(s.tags?.off ?? [])].sort())
            return (
              <div style={{ display: 'grid', gap: 5, padding: '8px 10px', border: '1px solid var(--border-light)', borderRadius: 10 }}>
                <div style={{ fontSize: 11, fontWeight: 700, letterSpacing: 0.4, color: 'var(--ink3)' }}>NAME TAGS — untick one that is on the wrong person</div>
                {people.map(p => {
                  const key = p.name.toLowerCase(), on = !tagOff.includes(key)
                  return (
                    <label key={key} style={{ display: 'flex', gap: 8, alignItems: 'baseline', fontSize: 12.5, color: on ? 'var(--ink)' : 'var(--ink4)', cursor: 'pointer' }}>
                      <input type="checkbox" checked={on} onChange={() => setTagOff(o => on ? [...o, key] : o.filter(x => x !== key))} />
                      <span><b>{p.name}</b>{p.role ? `, ${p.role}` : ''}</span>
                    </label>
                  )
                })}
                {changed && (
                  <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                    <Button variant="teal" disabled={tagBusy} onClick={() => { setTagBusy(true); void onTags(tagOff).finally(() => setTagBusy(false)) }}>{tagBusy ? 'Starting…' : 'Apply and re-render this clip'}</Button>
                    <span style={{ fontSize: 11.5, color: 'var(--ink3)' }}>Takes a few minutes. A review that is out for this clip will need sending again.</span>
                  </div>
                )}
              </div>
            )
          })()}
          <div style={{ display: 'grid', gap: 4, alignContent: 'start' }}>
            <div style={{ fontSize: 11, fontWeight: 700, letterSpacing: 0.4, color: 'var(--ink3)', padding: '4px 0' }}>CAPTIONS — click a time to jump there; type to correct a word</div>
            {s.captions.map(l => {
              const t0 = l.words[0]?.a ?? 0, active = l.id === activeId
              return (
                <div key={l.id} ref={active ? activeRef : undefined} style={{ display: 'grid', gridTemplateColumns: '64px 1fr', gap: 8, alignItems: 'start', padding: '4px 6px', borderRadius: 8, background: active ? 'var(--surface)' : 'none', borderLeft: `3px solid ${active ? accent : 'transparent'}` }}>
                  <button type="button" onClick={() => player.current?.seek(Math.max(0, t0 - 0.05))} style={{ background: 'none', border: 'none', cursor: 'pointer', color: 'var(--teal-mid)', fontSize: 12, fontVariantNumeric: 'tabular-nums', padding: '6px 0', textAlign: 'left', fontFamily: 'inherit' }}>
                    {l.part === 'teaser' ? 'Teaser' : fmtClock(t0)}
                  </button>
                  <textarea value={texts[l.id] ?? ''} rows={Math.max(1, Math.ceil((texts[l.id] ?? '').length / 70))} aria-label={`Caption at ${fmtClock(t0)}`}
                    onChange={e => { const next = { ...texts, [l.id]: e.target.value.replace(/\n/g, ' ') }; setTexts(next); queueSave(next, title) }}
                    style={{ width: '100%', resize: 'none', fontSize: 13.5, lineHeight: 1.5, color: 'var(--ink)', border: '1px solid var(--border-light)', borderRadius: 8, padding: '5px 8px', background: 'var(--card)', fontFamily: 'inherit' }} />
                </div>
              )
            })}
          </div>
          </div>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', borderTop: '1px solid var(--border-light)', paddingTop: 10 }}>
            {(['9x16', '16x9'] as Fmt[]).map(f => (
              <Button key={f} variant={f === fmt ? 'teal' : 'ghost'} disabled={s.hd[f].exporting || saveState === 'saving' || saveState === 'unsaved'} onClick={() => onDownload(f)}>
                {s.hd[f].exporting ? `Preparing HD ${f === '9x16' ? '9:16' : '16:9'}…` : `Download HD ${f === '9x16' ? '9:16' : '16:9'}`}
              </Button>
            ))}
            <span style={{ fontSize: 11.5, color: 'var(--ink4)', flex: 1, minWidth: 200 }}>{s.hd[fmt].ready ? 'The HD file is up to date — it downloads straight away.' : 'The HD file is made when you download: only the captions are burned in again (about a minute).'}</span>
          </div>
        </div>
      </div>
      {coverOpen && <CoverDialog s={s} accent={accent} onClose={() => setCoverOpen(false)} onCover={onCover} />}
    </div>
  )
}

/* The covers, large, with their text: change the words or which word is highlighted, and both covers are redrawn on the same frame. */
function CoverDialog({ s, accent, onClose, onCover }: { s: Short; accent: string; onClose: () => void; onCover: (title: string, keyword: string) => Promise<void> }) {
  const [text, setText] = useState(s.cover_text.title)
  const [hiWords, setHiWords] = useState<Set<string>>(() => new Set(s.cover_text.keyword.toLowerCase().split(/\s+/).filter(Boolean)))
  const [busy, setBusy] = useState(false), [err, setErr] = useState<string | null>(null)
  const words = text.split(/\s+/).filter(Boolean)
  const key = (w: string) => w.toLowerCase().replace(/[^a-z0-9']/g, '')
  const keyword = words.filter(w => hiWords.has(key(w))).map(key).filter((w, i, a) => a.indexOf(w) === i).join(' ')
  const changed = text.trim() !== s.cover_text.title || keyword !== s.cover_text.keyword.toLowerCase()
  useEffect(() => { const k = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); onClose() } }; window.addEventListener('keydown', k, true); return () => window.removeEventListener('keydown', k, true) }, [onClose])
  async function apply() {
    setBusy(true); setErr(null)
    try { await onCover(text.trim(), keyword) } catch (e) { setErr(e instanceof Error ? e.message : 'Could not update the cover.') } finally { setBusy(false) }
  }
  return (
    <div role="dialog" aria-label="Cover" onClick={e => { e.stopPropagation(); onClose() }} style={{ position: 'fixed', inset: 0, zIndex: 1100, background: 'rgba(0,0,0,0.7)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 20 }}>
      <div onClick={e => e.stopPropagation()} style={{ background: 'var(--card)', borderRadius: 14, padding: 18, width: 'min(1100px, 100%)', maxHeight: '94vh', overflowY: 'auto', display: 'grid', gap: 14 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <div style={{ fontSize: 15, fontWeight: 800, color: 'var(--ink)', flex: 1 }}>Cover</div>
          <Button variant="ghost" onClick={onClose}>Close</Button>
        </div>
        <div style={{ display: 'flex', gap: 14, alignItems: 'flex-start', flexWrap: 'wrap', position: 'relative' }}>
          {s.cover['9x16'] && <img src={s.cover['9x16']} alt="Cover 9:16" style={{ height: 'min(60vh, 560px)', borderRadius: 10, border: '1px solid var(--border-light)' }} />}
          {s.cover['16x9'] && <img src={s.cover['16x9']} alt="Cover 16:9" style={{ width: 'min(100%, 560px)', borderRadius: 10, border: '1px solid var(--border-light)' }} />}
          {s.cover_busy && <div style={{ position: 'absolute', inset: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'rgba(0,0,0,0.45)', color: '#fff', borderRadius: 10, fontSize: 14, fontWeight: 700 }}>Redrawing the covers…</div>}
        </div>
        <div style={{ display: 'grid', gap: 8, maxWidth: 720 }}>
          <label style={{ fontSize: 12, color: 'var(--ink3)', display: 'grid', gap: 4 }}>Text on the cover
            <textarea value={text} rows={2} maxLength={90} onChange={e => setText(e.target.value.replace(/\n/g, ' '))} style={{ fontSize: 15, fontWeight: 700, lineHeight: 1.4, color: 'var(--ink)', border: '1px solid var(--border)', borderRadius: 8, padding: '8px 10px', background: 'var(--surface)', resize: 'vertical', fontFamily: 'inherit' }} />
          </label>
          <div style={{ fontSize: 12, color: 'var(--ink3)' }}>Highlighted word(s) — click to switch on or off:</div>
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            {words.map((w, i) => { const on = hiWords.has(key(w)); return (
              <button key={i} type="button" onClick={() => setHiWords(h => { const n = new Set(h); if (n.has(key(w))) n.delete(key(w)); else n.add(key(w)); return n })}
                style={{ ...iconBtn, padding: '4px 9px', fontWeight: 700, color: on ? accent : 'var(--ink2)', borderColor: on ? accent : 'var(--border-light)' }}>{w}</button>
            ) })}
          </div>
          <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
            <Button variant="teal" disabled={busy || s.cover_busy || !changed || !text.trim()} onClick={() => void apply()}>{s.cover_busy ? 'Redrawing…' : busy ? 'Saving…' : 'Update cover'}</Button>
            <span style={{ fontSize: 11.5, color: err || s.cover_error ? 'var(--red)' : 'var(--ink4)' }}>{err ?? s.cover_error ?? 'Only the text is redrawn — the picture stays the same. Takes a few seconds.'}</span>
          </div>
        </div>
      </div>
    </div>
  )
}

/** The style-guide checks on a title or description (errors and warnings from the event's rules). */
function Findings({ list }: { list: Finding[] | undefined }) {
  const shown = (list ?? []).filter(f => f.severity !== 'info')
  if (!shown.length) return null
  return (
    <div style={{ display: 'grid', gap: 2 }}>
      {shown.map((f, i) => <div key={i} style={{ fontSize: 12, color: f.severity === 'error' ? 'var(--red)' : 'var(--amber, var(--ink2))' }}>⚠ {f.message}{f.match ? ` Found: “${f.match}”.` : ''}{f.suggested_fix ? ` Use: ${f.suggested_fix}.` : ''}</div>)}
    </div>
  )
}
