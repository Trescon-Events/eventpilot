'use client'
import { useCallback, useEffect, useRef, useState } from 'react'
import type { Choices, Now, PartKey, SetupState } from '@/app/lib/website-admin/setup-flow'

/* The saved state of one guided setup in the browser. What is shown is always the server's copy plus what this person changed and that is still on its way. */
export type View = {
  me: { id: string; name: string }; canEdit: boolean; event: { id: string; name: string; start: string | null; end: string | null; venue: string }; series: { key: string; name: string; short: string }; countries: string[]
  first: { link: string; place: string; country: string; googlePlace: string; place_suggested: string }; now: Now; registered: boolean; state: SetupState | null; rev: number; old: PartKey[]      // old = read more than a day ago, so it is read again before anything goes live
}
export type WebsiteLook = { folder: string; title: string; pages: number; dates: 'same' | 'different' | 'none' | 'unknown'; siteDates: string[]; place: { place: string; sure: boolean } }
export const SETUP_URL = '/api/events/website-admin/setup'
const LOST = 'EventPilot could not be reached. Check your connection and try again.'
type Answer = { ok: boolean; status: number; data: Record<string, unknown> & { error?: string; moved?: boolean; step?: number } }

/** What the steps show before anybody chose: suggestions. They are saved when the person continues. */
export function suggested(now: Now): Choices {
  const prefix = now.ads.prefix || now.ads.suggested
  return { cookies: { tools: {} }, forms: { items: {} }, google: { items: {}, titles: {}, old: {} }, ads: { use: !!prefix, prefix }, people: { alerts: now.alerts.saved ? now.alerts.on : true } }
}

export function useSetup(eventId: string) {
  const [view, setView] = useState<View | null>(null), [fatal, setFatal] = useState(''), [drafts, setDrafts] = useState<Partial<Choices>>({}), [note, setNote] = useState(''), [saving, setSaving] = useState(0), [others, setOthers] = useState<string[]>([])
  const state = useRef<SetupState | null>(null), rev = useRef(0), waiting = useRef<Partial<Record<PartKey, ReturnType<typeof setTimeout>>>>({}), chain = useRef<Promise<boolean>>(Promise.resolve(true)), typed = useRef<Partial<Choices>>({})

  const take = useCallback((v: View) => {      // an older answer that arrives late never replaces a newer one
    if (v.rev < rev.current) { setView(old => (old ? { ...v, state: old.state, rev: old.rev } : v)); return }
    rev.current = v.rev; state.current = v.state; setView(v)
  }, [])
  const send = useCallback(async (body: object): Promise<Answer> => {
    const r = await fetch(SETUP_URL, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ event_id: eventId, ...body }) }).catch(() => null), data = (await r?.json().catch(() => null)) ?? { error: LOST }
    if (r?.ok && data.now) take(data as View)
    else if (r?.ok && data.state && data.rev >= rev.current) { rev.current = data.rev; state.current = data.state; setView(old => (old ? { ...old, state: data.state, rev: data.rev } : old)) }
    return { ok: !!r?.ok, status: r?.status ?? 0, data }
  }, [eventId, take])
  const load = useCallback(async () => {
    const r = await fetch(`${SETUP_URL}?event_id=${eventId}`).catch(() => null), data = await r?.json().catch(() => null)
    if (r?.ok && data) { take(data as View); setFatal('') } else if (!state.current) setFatal(data?.error ?? LOST)
  }, [eventId, take])
  useEffect(() => { const t = setTimeout(() => void load(), 0); return () => clearTimeout(t) }, [load])

  // Coming back from another tab, for example after changing the people under Access: show what is true now.
  useEffect(() => {
    const back = () => { if (document.visibilityState === 'visible' && state.current) void load() }
    document.addEventListener('visibilitychange', back); return () => document.removeEventListener('visibilitychange', back)
  }, [load])

  const save = useCallback((part: PartKey): Promise<boolean> => {
    const run = async () => {
      const value = typed.current[part]; if (!value) return true
      setSaving(n => n + 1)
      const r = await send({ action: 'save', part, value, rev: state.current?.stamps[part]?.rev ?? 0 })
      setSaving(n => n - 1)
      if (r.ok) { if (typed.current[part] === value) { delete typed.current[part]; setDrafts({ ...typed.current }) } setNote(''); return true }
      if (r.data.moved) { delete typed.current[part]; setDrafts({ ...typed.current }); await load() }
      setNote(r.data.error ?? LOST); return false
    }
    chain.current = chain.current.then(run, run); return chain.current
  }, [load, send])
  /** Shown at once, saved a moment later, so typing does not send every letter. */
  const choose = useCallback(<P extends PartKey>(part: P, value: Choices[P]) => {
    typed.current = { ...typed.current, [part]: value }; setDrafts(typed.current); clearTimeout(waiting.current[part])
    waiting.current[part] = setTimeout(() => void save(part), 500)
  }, [save])
  /** Before moving on: everything typed in this step is on the server. */
  const settle = useCallback(async (part: PartKey, value: unknown): Promise<boolean> => {
    clearTimeout(waiting.current[part])
    if (!typed.current[part] && state.current?.choices[part]) return chain.current
    typed.current = { ...typed.current, [part]: typed.current[part] ?? value }; return save(part)
  }, [save])

  // Who else is here, and did they save something?
  const started = !!view?.state, canEdit = !!view?.canEdit
  useEffect(() => {
    if (!started || !canEdit) return
    let alive = true
    const ask = async () => { const r = await send({ action: 'here' }); if (!alive || !r.ok) return; setOthers((r.data.others as string[]) ?? []); if (Number(r.data.rev) > rev.current) await load() }
    void ask(); const t = setInterval(() => void ask(), 30_000)
    return () => { alive = false; clearInterval(t) }
  }, [started, canEdit, send, load])
  // Leaving with something typed a moment ago: send it now.
  useEffect(() => {
    const out = () => { for (const [part, value] of Object.entries(typed.current)) navigator.sendBeacon(SETUP_URL, new Blob([JSON.stringify({ event_id: eventId, action: 'save', part, value, rev: state.current?.stamps[part as PartKey]?.rev ?? 0 })], { type: 'application/json' })) }
    window.addEventListener('pagehide', out); return () => window.removeEventListener('pagehide', out)
  }, [eventId])

  const choices: Choices | null = view ? { ...suggested(view.now), ...view.state?.choices, ...drafts } : null
  return { view, fatal, choices, unsaved: saving > 0 || Object.keys(drafts).length > 0, note, setNote, saving: saving > 0, others, send, load, choose, settle }
}
export type Setup = ReturnType<typeof useSetup>
