'use client'

import { useEffect, useRef, useState } from 'react'
import { Badge, Button, Card, Textarea, Toast } from '@/app/components/ui'
import { COVER_LOGO_DEFAULTS, MARK_DEFAULTS, type ShortsConfig } from '@/app/lib/session-videos/shorts-logic'
import LogoPlacer from './LogoPlacer'

/* Admin Console → Creative Templates → Shorts: the event's look and rules for short clips. Producers make the clips themselves in
   Session Videos → a session → Short clips; this is only the template. */

type Upload = 'mark' | 'cover_logo' | 'music'

function Sec({ n, title, hint, children }: { n: number; title: string; hint?: string; children: React.ReactNode }) {
  return (
    <div style={{ display: 'grid', gap: 8, paddingTop: 14, borderTop: '1px solid var(--border-light)' }}>
      <div style={{ fontSize: 13.5, fontWeight: 800, color: 'var(--ink)' }}>{n}. {title}{hint && <span style={{ fontWeight: 400, color: 'var(--ink3)', fontSize: 12 }}> — {hint}</span>}</div>
      {children}
    </div>
  )
}
function Num({ label, value, min, max, step = 1, onChange }: { label: string; value: number; min: number; max: number; step?: number; onChange: (v: number) => void }) {
  return (
    <label style={{ fontSize: 11, color: 'var(--ink3)', display: 'grid', gap: 3 }}>{label}
      <input type="number" value={value} min={min} max={max} step={step} onChange={e => { const v = Number(e.target.value); if (Number.isFinite(v)) onChange(Math.min(max, Math.max(min, v))) }}
        style={{ padding: '7px 10px', borderRadius: 8, border: '1px solid var(--border)', background: 'var(--surface)', color: 'var(--ink)', fontSize: 13 }} />
    </label>
  )
}

export default function ShortsSettings({ eventId }: { eventId: string }) {
  const [draft, setDraft] = useState<ShortsConfig | null>(null)
  const [defaults, setDefaults] = useState<ShortsConfig | null>(null)
  const [savedJson, setSavedJson] = useState('')
  const [saved, setSaved] = useState(true)   // false = this event has never saved a Shorts template (clips would use the built-in default colours)
  const [busy, setBusy] = useState<string | null>(null)
  const [msg, setMsg] = useState<{ text: string; ok: boolean } | null>(null)
  const refs = { mark: useRef<HTMLInputElement>(null), cover_logo: useRef<HTMLInputElement>(null), music: useRef<HTMLInputElement>(null) }

  useEffect(() => {
    fetch(`/api/events/session-videos/shorts-settings?event_id=${eventId}`).then(r => r.json()).then((d: { config?: ShortsConfig; defaults?: ShortsConfig; saved?: boolean; error?: string }) => {
      if (!d.config) { setMsg({ text: d.error ?? 'Could not load the Shorts template.', ok: false }); return }
      setDraft(d.config); setDefaults(d.defaults ?? null); setSavedJson(JSON.stringify(d.config)); setSaved(d.saved !== false)
    }).catch(() => setMsg({ text: 'Could not load the Shorts template.', ok: false }))
  }, [eventId])

  if (!draft) return <div style={{ fontSize: 13, color: 'var(--ink3)' }}>{msg?.text ?? 'Loading…'}</div>
  const dirty = JSON.stringify(draft) !== savedJson
  const set = (p: Partial<ShortsConfig>) => setDraft(d => (d ? { ...d, ...p } : d))

  async function upload(kind: Upload, f: File) {
    setBusy(kind)
    try {
      const fd = new FormData(); fd.append('event_id', eventId); fd.append('kind', kind); fd.append('file', f)
      const r = await fetch('/api/events/session-videos/shorts-settings', { method: 'POST', body: fd })
      const j = await r.json().catch(() => ({})) as { url?: string; error?: string }
      if (!r.ok || !j.url) throw new Error(j.error ?? 'Upload failed.')
      set(kind === 'mark' ? { mark_url: j.url } : kind === 'cover_logo' ? { cover_logo_url: j.url } : { music_url: j.url })
      setMsg({ text: 'Uploaded — Save to keep it.', ok: true })
    } catch (e) { setMsg({ text: e instanceof Error ? e.message : 'Upload failed.', ok: false }) } finally { setBusy(null) }
  }
  async function save() {
    setBusy('save')
    try {
      const r = await fetch('/api/events/session-videos/shorts-settings', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ event_id: eventId, config: draft }) })
      const j = await r.json().catch(() => ({})) as { config?: ShortsConfig; error?: string }
      if (!r.ok || !j.config) throw new Error(j.error ?? 'Could not save.')
      setDraft(j.config); setSavedJson(JSON.stringify(j.config)); setSaved(true); setMsg({ text: 'Shorts template saved. New shorts use it; regenerate a session\'s shorts to apply it there.', ok: true })
    } catch (e) { setMsg({ text: e instanceof Error ? e.message : 'Could not save.', ok: false }) } finally { setBusy(null) }
  }
  const file = (kind: Upload, accept: string) => <input ref={refs[kind]} type="file" accept={accept} style={{ display: 'none' }} onChange={e => { const f = e.target.files?.[0]; if (f) void upload(kind, f); e.target.value = '' }} />

  return (
    <Card padded>
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, alignItems: 'flex-start', flexWrap: 'wrap' }}>
        <div>
          <div style={{ fontSize: 15, fontWeight: 800, color: 'var(--ink)' }}>Shorts</div>
          <div style={{ fontSize: 12.5, color: 'var(--ink3)', lineHeight: 1.6, maxWidth: 680 }}>
            The look and rules for short clips (YouTube Shorts, Reels, LinkedIn). Each short: a teaser line with music → a transition effect (chosen per set when shorts are generated) → the full moment, with word-by-word captions, name tags and the watermark. Producers make the shorts in Session Videos → a session → <b>Short clips</b>.
          </div>
        </div>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
          <Badge color={dirty ? 'amber' : 'teal'}>{dirty ? 'Unsaved changes' : 'Saved'}</Badge>
          <Button variant="teal" disabled={!!busy || !dirty} onClick={() => void save()}>{busy === 'save' ? 'Saving…' : 'Save template'}</Button>
        </div>
      </div>

      {!saved && (
        <div role="alert" style={{ marginTop: 10, padding: '10px 14px', borderRadius: 10, border: '1.5px solid var(--amber)', background: 'var(--surface)', fontSize: 13, color: 'var(--ink)', lineHeight: 1.55 }}>
          <strong>This event has no Shorts template yet.</strong> Until you save one, its shorts use the built-in default look (dark teal panels, a teal highlight, no logo, no music), which is the Dubai FinTech Summit style and probably not this event&apos;s brand. Set the colours, name tag, logo and music below, then press Save template.
        </div>
      )}
      <div style={{ display: 'grid', gap: 16, marginTop: 8 }}>
        <Sec n={1} title="Logo overlay" hint="any PNG or JPG — square or rectangular; shown during the main clip">
          {file('mark', 'image/png,image/jpeg,image/webp')}
          <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
            <Button variant={draft.mark_url ? 'ghost' : 'teal'} disabled={!!busy} onClick={() => refs.mark.current?.click()}>{busy === 'mark' ? 'Uploading…' : draft.mark_url ? 'Replace logo' : 'Upload logo'}</Button>
            {draft.mark_url && <Button variant="ghost" onClick={() => set({ mark_url: null })}>Remove</Button>}
            {draft.mark_url && <Button variant="ghost" onClick={() => set({ mark_pos: MARK_DEFAULTS })}>Reset position & size</Button>}
            <span style={{ fontSize: 12, color: 'var(--ink3)', maxWidth: 420 }}>The event mark, or a partner&rsquo;s logo. A transparent PNG blends best; a logo on its own background shows as that box.</span>
          </div>
          {draft.mark_url && <LogoPlacer url={draft.mark_url} pos={draft.mark_pos} onChange={(f, pp) => set({ mark_pos: { ...draft.mark_pos, [f]: pp } })} />}
          {draft.mark_url && (
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(220px, 1fr))', gap: 10, maxWidth: 560 }}>
              <Num label="Appears after the clip starts (s)" value={draft.mark_in} min={0} max={30} step={0.5} onChange={v => set({ mark_in: v })} />
              <Num label="Leaves before the end (s, 0 = stays)" value={draft.mark_out} min={0} max={30} step={0.5} onChange={v => set({ mark_out: v })} />
            </div>
          )}
          {draft.mark_url && <div style={{ fontSize: 11.5, color: 'var(--ink4)', lineHeight: 1.5, maxWidth: 700 }}>Not shown during the teaser. It scales in after the main clip has started, stays on, and scales out shortly before the end so the loop back to the teaser looks clean. Set “leaves before the end” to 0 to keep it on to the last frame.</div>}
        </Sec>

        <Sec n={2} title="Music" hint="plays at one steady low level under the teaser, then fades out as the talk starts">
          {file('music', '.mp3,.m4a,.aac,.wav,audio/*')}
          <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
            <Button variant={draft.music_url ? 'ghost' : 'teal'} disabled={!!busy} onClick={() => refs.music.current?.click()}>{busy === 'music' ? 'Uploading…' : draft.music_url ? 'Replace music' : 'Upload music'}</Button>
            {draft.music_url && <audio controls src={draft.music_url} style={{ height: 34 }} />}
            {draft.music_url && <Button variant="ghost" onClick={() => set({ music_url: null })}>Remove</Button>}
          </div>
          <label style={{ fontSize: 12, color: 'var(--ink2)', display: 'flex', gap: 10, alignItems: 'center', maxWidth: 420 }}>
            Level under the teaser
            <input type="range" min={0} max={0.5} step={0.01} value={draft.music_level} onChange={e => set({ music_level: Number(e.target.value) })} style={{ flex: 1 }} />
            <span style={{ width: 40, textAlign: 'right' }}>{Math.round(draft.music_level * 100)}%</span>
          </label>
          <div style={{ fontSize: 11.5, color: 'var(--ink4)' }}>Use music you have the rights to — platforms (YouTube Content ID) can flag or mute tracks registered by someone else.</div>
        </Sec>

        <Sec n={3} title="Cover logo" hint="any PNG or JPG; placed on both cover images">
          {file('cover_logo', 'image/png,image/jpeg,image/webp')}
          <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
            <Button variant={draft.cover_logo_url ? 'ghost' : 'teal'} disabled={!!busy} onClick={() => refs.cover_logo.current?.click()}>{busy === 'cover_logo' ? 'Uploading…' : draft.cover_logo_url ? 'Replace logo' : 'Upload logo'}</Button>
            {draft.cover_logo_url && <Button variant="ghost" onClick={() => set({ cover_logo_url: null })}>Remove</Button>}
            {draft.cover_logo_url && <Button variant="ghost" onClick={() => set({ cover_logo_pos: COVER_LOGO_DEFAULTS })}>Reset position & size</Button>}
          </div>
          {draft.cover_logo_url && <LogoPlacer url={draft.cover_logo_url} pos={draft.cover_logo_pos} animate={false} videoW={{ '9x16': 1080, '16x9': 1280 }}
            labels={{ '9x16': 'Cover 9:16', '16x9': 'Cover 16:9' }} onChange={(f, pp) => set({ cover_logo_pos: { ...draft.cover_logo_pos, [f]: pp } })} />}
          {draft.cover_logo_url && <div style={{ fontSize: 11.5, color: 'var(--ink4)', lineHeight: 1.5, maxWidth: 700 }}>The hook title sits in the lower part of the 9:16 cover and on the side away from the speaker on the 16:9 cover — keep the logo clear of those. Existing covers pick up a new position when their text is next updated, or when the shorts are regenerated.</div>}
        </Sec>

        <Sec n={4} title="Colours">
          <div style={{ display: 'flex', gap: 16, flexWrap: 'wrap' }}>
            {([['accent', 'Highlight (current caption word, hook keyword)'], ['panel', 'Panels (hook title, name tag, cover)']] as const).map(([k, label]) => (
              <label key={k} style={{ fontSize: 12, color: 'var(--ink2)', display: 'flex', gap: 8, alignItems: 'center' }}>
                <input type="color" value={draft[k]} onChange={e => set({ [k]: e.target.value } as Partial<ShortsConfig>)} style={{ width: 40, height: 30, border: '1px solid var(--border)', borderRadius: 6, background: 'none', padding: 2 }} />
                {label}
              </label>
            ))}
          </div>
          <div style={{ fontSize: 12.5, fontWeight: 700, color: 'var(--ink2)', marginTop: 6 }}>Name tag <span style={{ fontWeight: 400, color: 'var(--ink3)' }}>— shown the first time each person speaks in a clip; the panel colour is the one above</span></div>
          <div style={{ display: 'flex', gap: 16, flexWrap: 'wrap', alignItems: 'center' }}>
            {([['tag_name', 'Name'], ['tag_role', 'Title and company'], ['tag_bar', 'Bar on the left edge']] as const).map(([k, label]) => (
              <label key={k} style={{ fontSize: 12, color: 'var(--ink2)', display: 'flex', gap: 8, alignItems: 'center' }}>
                <input type="color" value={draft[k]} onChange={e => set({ [k]: e.target.value } as Partial<ShortsConfig>)} style={{ width: 40, height: 30, border: '1px solid var(--border)', borderRadius: 6, background: 'none', padding: 2 }} />
                {label}
              </label>
            ))}
            <div style={{ width: 130 }}><Num label="Stays on screen (s)" value={draft.tag_secs} min={2} max={10} step={0.2} onChange={v => set({ tag_secs: v })} /></div>
          </div>
          {/* the same tag the worker draws (shorts-render.ts namePng): panel at 92%, bar, bold name, lighter title; sample text only */}
          <div aria-label="Name tag preview" style={{ padding: 18, borderRadius: 10, background: 'linear-gradient(135deg, dimgray, black)', width: 'fit-content', maxWidth: '100%' }}>
            <div style={{ display: 'flex', borderRadius: 7, overflow: 'hidden', background: draft.panel, opacity: 0.92, fontFamily: 'Inter, "Helvetica Neue", Helvetica, Arial, sans-serif' }}>
              <div style={{ width: 6, background: draft.tag_bar }} />
              <div style={{ padding: '9px 18px 10px 14px' }}>
                <div style={{ fontSize: 17, fontWeight: 800, color: draft.tag_name, lineHeight: 1.25 }}>Farah Elbahrawy</div>
                <div style={{ fontSize: 13.5, fontWeight: 500, color: draft.tag_role, lineHeight: 1.3 }}>Journalist, Bloomberg News</div>
              </div>
            </div>
          </div>
        </Sec>

        <Sec n={5} title="Clips" hint="how many, and the longest a short may be">
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(160px, 1fr))', gap: 10, maxWidth: 520 }}>
            <Num label="Shorts per session" value={draft.clip_count} min={1} max={12} onChange={v => set({ clip_count: Math.round(v) })} />
            <Num label="Longest clip (seconds)" value={draft.max_seconds} min={30} max={175} step={5} onChange={v => set({ max_seconds: Math.round(v) })} />
          </div>
          <div style={{ fontSize: 11.5, color: 'var(--ink4)' }}>Clips are as long as the complete moment needs, up to this limit (YouTube Shorts: 3 minutes including the teaser). Shorter where a tangent can be left out; never cut while a point is being made.</div>
        </Sec>

        <Sec n={6} title="Split screen" hint="two people stacked, captions in the middle (vertical format)">
          <label style={{ fontSize: 12.5, color: 'var(--ink2)', display: 'flex', gap: 8, alignItems: 'center' }}>
            <input type="checkbox" checked={draft.split_enabled} onChange={e => set({ split_enabled: e.target.checked })} /> Use split screen when it makes sense
          </label>
          {draft.split_enabled && <>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(200px, 1fr))', gap: 10, maxWidth: 560 }}>
              <Num label="Camera shot at least (s)" value={draft.split_min_shot} min={1} max={30} step={0.5} onChange={v => set({ split_min_shot: v })} />
              <Num label="…or a wide shot longer than (s)" value={draft.split_long_wide} min={2} max={120} onChange={v => set({ split_long_wide: v })} />
            </div>
            <div style={{ fontSize: 11.5, color: 'var(--ink4)', lineHeight: 1.6, maxWidth: 680 }}>
              A split screen is only used on a camera shot that shows two or more people on stage and lasts at least the first number — and only when there is a reason: someone hands over to someone else during the shot (question → answer, back-and-forth), or the wide shot runs longer than the second number. It shows the two people in the exchange. Otherwise the picture zooms in on whoever is talking. Works for fireside chats and panels alike.
            </div>
          </>}
        </Sec>

        <Sec n={7} title="Editorial guidance" hint="what the clip picker must respect — keep it short; it should not make the picker over-cautious">
          <Textarea value={draft.guidance} rows={7} onChange={e => set({ guidance: e.target.value })} style={{ fontSize: 13, lineHeight: 1.55 }} />
          <GuidanceTools draft={draft} defaults={defaults} set={set} />
          <div style={{ fontSize: 11.5, color: 'var(--ink4)' }}>Viewer interest always comes first. Example for a Dubai event: “Never feature anything that puts Dubai, the UAE, DIFC or the summit in a negative light; positive mentions are welcome.”</div>
        </Sec>
      </div>
      <Toast message={msg?.text ?? null} type={msg?.ok ? 'success' : 'error'} onClose={() => setMsg(null)} />
    </Card>
  )
}

/* Guarding the guidance text: "Reset" asks first and can be undone; nothing is stored until Save; and every saved version is kept, so an
   earlier one can always be brought back. */
function GuidanceTools({ draft, defaults, set }: { draft: ShortsConfig; defaults: ShortsConfig | null; set: (p: Partial<ShortsConfig>) => void }) {
  const [confirm, setConfirm] = useState(false)
  const [undo, setUndo] = useState<string | null>(null)
  const [showHist, setShowHist] = useState(false)
  const hist = draft.guidance_history
  return (
    <div style={{ display: 'grid', gap: 6 }}>
      <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
        {defaults && draft.guidance !== defaults.guidance && !confirm && <Button variant="ghost" onClick={() => setConfirm(true)}>Reset to the standard guidance…</Button>}
        {confirm && <span style={{ display: 'flex', gap: 6, alignItems: 'center', fontSize: 12.5, color: 'var(--ink2)' }}>Replace your text with the standard guidance?
          <Button variant="teal" onClick={() => { setUndo(draft.guidance); set({ guidance: defaults!.guidance }); setConfirm(false) }}>Replace</Button>
          <Button variant="ghost" onClick={() => setConfirm(false)}>Cancel</Button></span>}
        {undo !== null && <Button variant="ghost" onClick={() => { set({ guidance: undo }); setUndo(null) }}>↶ Undo reset</Button>}
        {hist.length > 0 && <Button variant="ghost" onClick={() => setShowHist(h => !h)}>{showHist ? 'Hide earlier versions' : `Earlier versions (${hist.length})`}</Button>}
      </div>
      {showHist && (
        <div style={{ display: 'grid', gap: 6, maxHeight: 320, overflowY: 'auto' }}>
          {hist.map((h, i) => (
            <div key={i} style={{ border: '1px solid var(--border-light)', borderRadius: 8, padding: '8px 10px', display: 'grid', gap: 4 }}>
              <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                <span style={{ fontSize: 11.5, color: 'var(--ink3)', flex: 1 }}>Replaced {new Date(h.at).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}{h.by ? ` by ${h.by}` : ''}</span>
                <Button variant="ghost" disabled={h.text === draft.guidance} onClick={() => { setUndo(draft.guidance); set({ guidance: h.text }) }}>{h.text === draft.guidance ? 'Current' : 'Restore'}</Button>
              </div>
              <div style={{ fontSize: 12, color: 'var(--ink2)', whiteSpace: 'pre-wrap', lineHeight: 1.5 }}>{h.text}</div>
            </div>
          ))}
        </div>
      )}
      <div style={{ fontSize: 11.5, color: 'var(--ink4)' }}>Nothing changes until you press Save template, and every saved version is kept here — a reset can always be undone.</div>
    </div>
  )
}
