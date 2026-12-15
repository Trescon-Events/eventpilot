'use client'

import { useRef, useState } from 'react'
import { Badge, Button } from '@/app/components/ui'
import { DEFAULT_TRANSITION, SHORT_TRANSITIONS, fmtClock, isTransition, type ShortTransition } from '@/app/lib/session-videos/shorts-logic'
import type { Draft, DraftClip, TeaserChoice } from '@/app/lib/session-videos/shorts-teasers'

/* Teaser choice (11 Dec 2026): the first run of "Generate shorts" stops here. Each clip shows 5 opening-line options (text + where in the
   session it is said); the producer picks one — or any other line of the clip — and approves; only then are the shorts built. The best option is
   preselected, so a clip that needs no change needs no click. The current shorts stay as they are until the approval.
   Step 1 on the same page (12 Dec 2026): the transition effect between each teaser and its clip — ONE choice for the whole set, shown as four looping previews. */

type Api = (body: Record<string, unknown>) => Promise<Record<string, unknown>>
const card: React.CSSProperties = { border: '1px solid var(--border-light)', borderRadius: 12, background: 'var(--card)', padding: '12px 14px', display: 'grid', gap: 10 }

export default function TeaserChooser({ draft, hasShorts, api, onDone, onError }: { draft: Draft; hasShorts: boolean; api: Api; onDone: () => void | Promise<void>; onError: (m: string) => void }) {
  const [choices, setChoices] = useState<Record<number, TeaserChoice>>(() => Object.fromEntries(draft.clips.map(c => [c.id, c.choice])))
  const [busy, setBusy] = useState(false)
  const [fx, setFx] = useState<ShortTransition>(() => (isTransition(draft.transition) ? draft.transition : DEFAULT_TRANSITION))
  const [more, setMore] = useState<Set<number>>(new Set())

  async function pick(c: DraftClip, choice: TeaserChoice) {
    const before = choices[c.id]
    setChoices(x => ({ ...x, [c.id]: choice }))
    try { await api({ action: 'choose_teaser', clip_id: c.id, choice }) } catch (e) { setChoices(x => ({ ...x, [c.id]: before })); onError(e instanceof Error ? e.message : 'Could not save the choice.') }
  }
  async function pickFx(t: ShortTransition) {
    const before = fx
    setFx(t)
    try { await api({ action: 'choose_transition', transition: t }) } catch (e) { setFx(before); onError(e instanceof Error ? e.message : 'Could not save the effect.') }
  }
  async function go(action: 'approve_teasers' | 'discard_teasers') {
    setBusy(true)
    try { await api({ action }); await onDone() } catch (e) { onError(e instanceof Error ? e.message : 'Failed.') } finally { setBusy(false) }
  }
  const selected = (c: DraftClip): TeaserChoice => { const v = choices[c.id]; return v === null || v === undefined ? (c.options.length ? 0 : null) : v }
  const usable = draft.clips.filter(c => selected(c) !== null).length

  return (
    <div style={{ display: 'grid', gap: 12 }}>
      <div style={{ ...card, borderColor: 'var(--teal)' }}>
        <div style={{ fontSize: 15, fontWeight: 800, color: 'var(--ink)' }}>Set up the shorts: effect, then teasers</div>
        <div style={{ fontSize: 12.5, color: 'var(--ink3)', lineHeight: 1.55 }}>
          The teaser is the line played first, before the transition effect takes the viewer to the clip — it decides whether someone keeps watching. Pick the one that makes you want to know more; the best option is already selected.
          Nothing is built until you approve{hasShorts ? ', and your current shorts stay as they are until then' : ''}.
        </div>
      </div>
      <div style={card}>
        <div>
          <div style={{ fontSize: 15, fontWeight: 800, color: 'var(--ink)' }}>1 · Choose the transition effect</div>
          <div style={{ fontSize: 12.5, color: 'var(--ink3)', lineHeight: 1.55, marginTop: 3 }}>
            The effect between each teaser and its clip. One choice for the whole set — all {draft.clips.length} shorts get the same one. Each preview shows the teaser, the effect, then the start of the clip (turn the sound on with the button under it).
          </div>
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', gap: 12 }}>
          {SHORT_TRANSITIONS.map(t => <FxCard key={t.id} t={t} selected={fx === t.id} onPick={() => void pickFx(t.id)} />)}
        </div>
      </div>
      <div style={{ fontSize: 15, fontWeight: 800, color: 'var(--ink)', padding: '4px 2px 0' }}>2 · Choose the teaser for each clip</div>
      {draft.clips.map(c => {
        const sel = selected(c), custom = sel !== null && typeof sel === 'object'
        return (
          <div key={c.id} style={card}>
            <div>
              <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                <span style={{ fontSize: 14.5, fontWeight: 800, color: 'var(--ink)' }}>{c.hook}</span>
                <Badge>{c.speaker || 'Clip'} · from {fmtClock(c.start_at)}</Badge>
              </div>
              {c.summary && <div style={{ fontSize: 12.5, color: 'var(--ink3)', marginTop: 3 }}>{c.summary}</div>}
            </div>
            {!c.options.length && <div style={{ fontSize: 12.5, color: 'var(--amber)' }}>No strong standalone teaser was found for this clip. Pick a line below, or the clip is left out.</div>}
            <div style={{ display: 'grid', gap: 6 }}>
              {c.options.map((o, k) => (
                <label key={k} style={{ display: 'flex', gap: 10, alignItems: 'flex-start', padding: '8px 10px', borderRadius: 9, border: `1px solid ${sel === k ? 'var(--teal)' : 'var(--border-light)'}`, cursor: 'pointer', background: sel === k ? 'var(--surface)' : 'transparent' }}>
                  <input type="radio" name={`t${c.id}`} checked={sel === k} onChange={() => void pick(c, k)} style={{ marginTop: 4 }} />
                  <span style={{ display: 'grid', gap: 3, minWidth: 0 }}>
                    <span style={{ fontSize: 13.5, color: 'var(--ink)', lineHeight: 1.5 }}>“{o.text}”</span>
                    <span style={{ fontSize: 11.5, color: 'var(--ink3)' }}>
                      {fmtClock(o.at)}{o.angle ? ` · ${o.angle}` : ''}{k === 0 ? ' · top pick' : ''}{o.why ? ` — ${o.why}` : ''}
                    </span>
                  </span>
                </label>
              ))}
            </div>
            <div>
              <button type="button" onClick={() => setMore(s => { const n = new Set(s); if (n.has(c.id)) n.delete(c.id); else n.add(c.id); return n })}
                style={{ background: 'none', border: 'none', color: 'var(--teal)', fontWeight: 700, fontSize: 12.5, cursor: 'pointer', padding: 0, fontFamily: 'inherit' }}>
                {more.has(c.id) || custom ? '▾' : '▸'} Use a different line from this clip{custom ? ' (chosen)' : ''}
              </button>
              {(more.has(c.id) || custom) && (
                <div style={{ display: 'grid', gap: 4, marginTop: 6, maxHeight: 260, overflowY: 'auto' }}>
                  {c.sentences.map((s, i) => {
                    const on = custom && (sel as { s0: number }).s0 === i && (sel as { s1: number }).s1 === i
                    return (
                      <label key={i} style={{ display: 'flex', gap: 8, alignItems: 'flex-start', fontSize: 12.5, color: 'var(--ink2)', cursor: 'pointer', padding: '3px 4px', borderRadius: 6, background: on ? 'var(--surface)' : 'transparent' }}>
                        <input type="radio" name={`t${c.id}`} checked={on} onChange={() => void pick(c, { s0: i, s1: i })} style={{ marginTop: 3 }} />
                        <span><span style={{ color: 'var(--ink3)' }}>{fmtClock(s.at)}</span> {s.text}</span>
                      </label>
                    )
                  })}
                </div>
              )}
            </div>
          </div>
        )
      })}
      <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
        <Button variant="teal" disabled={busy || !usable} onClick={() => void go('approve_teasers')}>{busy ? 'Starting…' : `Approve and generate ${usable} short${usable === 1 ? '' : 's'}`}</Button>
        <Button variant="ghost" disabled={busy} onClick={() => void go('discard_teasers')}>Discard</Button>
      </div>
    </div>
  )
}

function FxCard({ t, selected, onPick }: { t: (typeof SHORT_TRANSITIONS)[number]; selected: boolean; onPick: () => void }) {
  const ref = useRef<HTMLVideoElement>(null)
  const [sound, setSound] = useState(false)
  function toggleSound(e: React.MouseEvent) {
    e.stopPropagation()
    const v = ref.current; if (!v) return
    v.muted = sound; setSound(!sound); if (!sound) { v.currentTime = 0; void v.play() }
  }
  return (
    <div onClick={onPick} role="radio" aria-checked={selected} tabIndex={0} onKeyDown={e => { if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); onPick() } }}
      style={{ cursor: 'pointer', borderRadius: 12, border: `2px solid ${selected ? 'var(--teal)' : 'var(--border-light)'}`, background: selected ? 'var(--surface)' : 'transparent', padding: 8, display: 'grid', gap: 6 }}>
      <video ref={ref} src={`/shorts-fx/${t.id}.mp4`} autoPlay loop muted playsInline preload="auto" style={{ width: '100%', aspectRatio: '9 / 16', borderRadius: 8, background: 'var(--ink)', display: 'block' }} />
      <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
        <input type="radio" readOnly checked={selected} tabIndex={-1} />
        <span style={{ fontSize: 13.5, fontWeight: 800, color: 'var(--ink)' }}>{t.label}</span>
      </div>
      <div style={{ fontSize: 11.5, color: 'var(--ink3)', lineHeight: 1.45 }}>{t.blurb}</div>
      <button type="button" onClick={toggleSound} style={{ justifySelf: 'start', fontSize: 11.5, padding: '3px 8px', borderRadius: 7, border: '1px solid var(--border-light)', background: 'transparent', color: 'var(--ink2)', cursor: 'pointer' }}>{sound ? '🔇 Sound off' : '🔊 Sound on'}</button>
    </div>
  )
}
