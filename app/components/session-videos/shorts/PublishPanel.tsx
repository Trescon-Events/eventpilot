'use client'

import { useMemo, useState } from 'react'
import { Button } from '@/app/components/ui'
import { defaultCaption, PLATFORM_LABEL, youtubeTitle, type PubStatus } from '@/app/lib/session-videos/shorts-publish-logic'

/* Publish an approved clip (HD 9:16) to the event's channels (Instagram, LinkedIn, X, YouTube…) through HubSpot Social, as the person who presses Publish. Manual: pick channels, edit the
   text, post now or schedule (in the event's clock). Nothing goes out without the button. */

export type PublishData = {
  channels: Array<{ key: string; kind: 'postiz' | 'youtube' | 'hubspot'; id: string; platform: string; label: string; name: string }>
  problems: string[]
  hubspot?: { code: string; message: string } | null   // this person's HubSpot sign-in is missing / expired / not set up
  publications: Record<string, Array<{ id: string; short_id: string; channel_kind: 'postiz' | 'youtube' | 'hubspot'; channel_id: string; platform: string; channel_name: string | null; format: '9x16' | '16x9'; status: PubStatus; scheduled_for: string | null; url: string | null; error: string | null; yt_settings_note?: string | null; caption: string }>>
}
const STATUS: Record<PubStatus, string> = { preparing: 'Getting the HD file ready…', queued: 'Sending…', scheduled: 'Scheduled', published: 'Posted', failed: 'Failed', cancelled: 'Cancelled' }
const lbl: React.CSSProperties = { fontSize: 11, fontWeight: 700, letterSpacing: 0.4, color: 'var(--ink3)' }
const field: React.CSSProperties = { width: '100%', resize: 'vertical', fontSize: 13, lineHeight: 1.45, color: 'var(--ink)', border: '1px solid var(--border-light)', borderRadius: 8, padding: '6px 8px', background: 'var(--surface)', fontFamily: 'inherit' }

export default function PublishPanel({ shortId, title, summary, approved, hd, data, api, onChanged, onMsg }: {
  shortId: string; title: string; summary: string; approved: boolean; hd: Record<'9x16' | '16x9', boolean>; data: PublishData
  api: (b: Record<string, unknown>) => Promise<Record<string, unknown>>; onChanged: () => Promise<void> | void; onMsg: (text: string, ok: boolean) => void
}) {
  const pubs = data.publications[shortId] ?? []
  const live = (key: string) => pubs.find(p => `${p.channel_kind}:${p.channel_id}` === key && p.status !== 'failed' && p.status !== 'cancelled')
  const free = data.channels.filter(c => !live(c.key))
  const [sel, setSel] = useState<Record<string, boolean>>({})
  const [texts, setTexts] = useState<Record<string, string>>({})
  const [fmts, setFmts] = useState<Record<string, '9x16' | '16x9'>>({})
  const fmtOf = (k: string) => fmts[k] ?? '9x16'
  const [yt, setYt] = useState<string | null>(null)
  const [when, setWhen] = useState('')
  const [busy, setBusy] = useState(false)
  const on = (k: string) => sel[k] ?? true    // every channel is ticked by default
  const textOf = (c: PublishData['channels'][number]) => texts[c.key] ?? defaultCaption(c.platform, title, summary)
  const picked = useMemo(() => free.filter(c => on(c.key)), [free, sel]) // eslint-disable-line react-hooks/exhaustive-deps

  async function go() {
    setBusy(true)
    try {
      const r = await api({ action: 'publish', short_id: shortId, schedule_at: when || null, channels: picked.map(c => ({ kind: c.kind, id: c.id, caption: textOf(c), format: fmtOf(c.key), title: c.platform === 'youtube' ? (yt ?? youtubeTitle(title)) : undefined })) })
      onMsg(`${when ? 'Scheduled' : 'Sending'} to ${r.created as number} channel${r.created === 1 ? '' : 's'}.`, true)
      await onChanged()
    } catch (e) { onMsg(e instanceof Error ? e.message : 'Could not publish.', false) } finally { setBusy(false) }
  }
  async function cancel(id: string) { try { await api({ action: 'cancel_publication', publication_id: id }); await onChanged() } catch (e) { onMsg(e instanceof Error ? e.message : 'Could not cancel.', false) } }

  return (
    <div style={{ display: 'grid', gap: 8, padding: '10px 12px', border: '1px solid var(--border-light)', borderRadius: 10 }}>
      <div style={lbl}>PUBLISH — HD clip with captions; pick vertical or wide per channel</div>
      {!approved && <div style={{ fontSize: 12.5, color: 'var(--ink3)' }}>Publishing opens when this clip is approved (internal and client, or marked Not required). Any change after approval needs approval again.</div>}
      {data.problems.map((p, i) => <div key={i} style={{ fontSize: 12, color: 'var(--red)' }}>{p}</div>)}
      {data.hubspot && approved && (
        <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap', fontSize: 12.5, color: 'var(--ink2)', background: 'var(--surface)', border: '1px solid var(--border-light)', borderRadius: 8, padding: '8px 10px' }}>
          <span style={{ flex: '1 1 240px' }}>{data.hubspot.code === 'client_not_configured' ? 'HubSpot publishing has not been set up yet — ask an admin to finish it in Global Integrations.' : data.hubspot.code === 'needs_reconnect' ? 'Your HubSpot sign-in has expired. Reconnect to publish — posts go out under your name.' : 'Connect your HubSpot account to publish — posts go out under your name, and appear in the team’s HubSpot social calendar.'}</span>
          {data.hubspot.code !== 'client_not_configured' && <a href={`/api/integrations/hubspot-social/connect?return=${encodeURIComponent(typeof window === 'undefined' ? '/' : window.location.pathname + window.location.search)}`}><Button variant="teal">{data.hubspot.code === 'needs_reconnect' ? 'Reconnect HubSpot' : 'Connect HubSpot'}</Button></a>}
        </div>
      )}

      {pubs.length > 0 && (
        <div style={{ display: 'grid', gap: 4 }}>
          {pubs.map(p => (
            <div key={p.id} style={{ fontSize: 12.5, display: 'flex', gap: 8, alignItems: 'baseline', flexWrap: 'wrap' }}>
              <b style={{ minWidth: 76 }}>{PLATFORM_LABEL[p.platform] ?? p.platform} <span style={{ fontWeight: 400, color: 'var(--ink3)' }}>{p.format === '16x9' ? '16:9' : '9:16'}</span></b>
              <span style={{ color: p.status === 'failed' ? 'var(--red)' : p.status === 'published' ? 'var(--green)' : 'var(--ink2)' }}>{STATUS[p.status]}{p.status === 'scheduled' && p.scheduled_for ? ` for ${new Date(p.scheduled_for).toLocaleString()}` : ''}</span>
              {p.url && <a href={p.url} target="_blank" rel="noreferrer" style={{ color: 'var(--accent)' }}>Open ↗</a>}
              {(p.status === 'preparing' || p.status === 'queued' || p.status === 'scheduled') && <button type="button" onClick={() => void cancel(p.id)} style={{ background: 'none', border: 'none', color: 'var(--ink3)', cursor: 'pointer', textDecoration: 'underline', fontSize: 12 }}>Cancel</button>}
              {p.error && <span style={{ flexBasis: '100%', color: 'var(--red)', fontSize: 12 }}>{p.error}</span>}
              {p.yt_settings_note && <span style={{ flexBasis: '100%', color: 'var(--amber)', fontSize: 12 }}>{p.yt_settings_note}</span>}
            </div>
          ))}
        </div>
      )}

      {approved && free.length > 0 && (
        <>
          {free.map(c => (
            <div key={c.key} style={{ display: 'grid', gap: 4 }}>
              <label style={{ display: 'flex', gap: 8, alignItems: 'center', fontSize: 13, fontWeight: 600, cursor: 'pointer' }}>
                <input type="checkbox" checked={on(c.key)} onChange={e => setSel(s => ({ ...s, [c.key]: e.target.checked }))} />
                {c.label} <span style={{ fontWeight: 400, color: 'var(--ink3)' }}>— {c.name}</span>
                <select value={fmtOf(c.key)} onChange={e => setFmts(f => ({ ...f, [c.key]: e.target.value as '9x16' | '16x9' }))} aria-label={`${c.label} format`} style={{ marginLeft: 'auto', fontSize: 12.5, border: '1px solid var(--border-light)', borderRadius: 6, padding: '2px 6px', background: 'var(--surface)', color: 'var(--ink)' }}>
                  <option value="9x16">Vertical 9:16</option><option value="16x9">Wide 16:9</option>
                </select>
              </label>
              {on(c.key) && (
                <>
                  {c.platform === 'youtube' && <input value={yt ?? youtubeTitle(title)} maxLength={100} onChange={e => setYt(e.target.value)} aria-label="YouTube title" style={{ ...field, resize: undefined }} />}
                  <textarea rows={c.platform === 'twitter' ? 3 : 4} value={textOf(c)} onChange={e => setTexts(t => ({ ...t, [c.key]: e.target.value }))} aria-label={`${c.label} text`} style={field} />
                  {c.platform === 'twitter' && <div style={{ fontSize: 11.5, color: textOf(c).length > 280 ? 'var(--red)' : 'var(--ink4)' }}>{textOf(c).length}/280</div>}
                </>
              )}
            </div>
          ))}
          {picked.some(c => !hd[fmtOf(c.key)]) && <div style={{ fontSize: 12, color: 'var(--ink3)' }}>The HD file with the current captions is made first (about a minute), then it is sent.</div>}
          <label style={{ display: 'flex', gap: 8, alignItems: 'center', fontSize: 12.5, color: 'var(--ink2)' }}>
            Schedule (event time, optional)
            <input type="datetime-local" value={when} onChange={e => setWhen(e.target.value)} style={{ ...field, width: 'auto', resize: undefined }} />
          </label>
          <div><Button disabled={busy || picked.length === 0} onClick={() => void go()}>{busy ? 'Working…' : when ? `Schedule on ${picked.length} channel${picked.length === 1 ? '' : 's'}` : `Post now to ${picked.length} channel${picked.length === 1 ? '' : 's'}`}</Button></div>
        </>
      )}
    </div>
  )
}
