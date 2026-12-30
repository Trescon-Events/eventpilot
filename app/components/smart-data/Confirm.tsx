'use client'
import { useEffect, useRef, useState } from 'react'
import { Button } from '@/app/components/ui'
import { field, small } from './kit'

export interface Ask {
  title: string
  /** what it was and what it will be */
  lines: { what: string; before?: string; after: string }[]
  note?: string
  /** the words on the last button */
  action: string
  /** Set when HubSpot itself is changed: a third step, where the person types these words. */
  hubspot?: { type: string; warning: string }
  run: (typed: string) => Promise<string | null>
}
/** Every change on the page is confirmed twice; a change in HubSpot itself three times, the last by typing the name. */
export function Confirm({ ask, onClose }: { ask: Ask; onClose: () => void }) {
  const box = useRef<HTMLDialogElement>(null), [step, setStep] = useState(1), [readyFor, setReadyFor] = useState(0), [seen, setSeen] = useState(false), [typed, setTyped] = useState(''), [busy, setBusy] = useState(false), [err, setErr] = useState('')
  const steps = ask.hubspot ? 3 : 2, last = step === steps
  useEffect(() => { const d = box.current; if (d && !d.open) d.showModal(); return () => d?.close() }, [])
  // The next button is where the last one was, so a double click must not pass two steps.
  useEffect(() => { const t = setTimeout(() => setReadyFor(step), 700); return () => clearTimeout(t) }, [step])
  const ok = readyFor === step && !busy && (step !== 2 || !ask.hubspot || seen) && (step !== 3 || typed === ask.hubspot?.type)
  async function next() {
    if (!ok) return
    if (!last) return setStep(step + 1)
    setBusy(true); setErr('')
    const e = await ask.run(typed)
    setBusy(false)
    if (e) setErr(e); else onClose()
  }
  return (
    <dialog ref={box} aria-label={ask.title} onCancel={e => { e.preventDefault(); if (!busy) onClose() }} style={{ width: 'min(560px, 92vw)', margin: 'auto', padding: 0, borderRadius: 14, border: `1px solid ${ask.hubspot ? 'var(--red)' : 'var(--border)'}`, background: 'var(--card)', color: 'var(--ink)' }}>
      <form onSubmit={e => { e.preventDefault(); void next() }} style={{ display: 'grid', gap: 14, padding: 22, fontSize: 13.5 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12 }}><b style={{ fontSize: 16 }}>{ask.title}</b><span style={small}>Step {step} of {steps}</span></div>
        {ask.hubspot && <div role="alert" style={{ border: '1px solid var(--red)', background: 'color-mix(in srgb, var(--red) 14%, transparent)', borderRadius: 10, padding: '10px 12px' }}><b style={{ color: 'var(--red)' }}>Warning: this changes HubSpot itself.</b><div>{ask.hubspot.warning}</div></div>}
        <div style={{ display: 'grid', gap: 8 }}>{ask.lines.map(l => <div key={l.what} style={{ ...field, padding: '9px 11px' }}><div style={small}>{l.what}</div>{l.before !== undefined && <div>Now: <b>{l.before}</b></div>}<div>{l.before !== undefined ? 'After: ' : ''}<b>{l.after}</b></div></div>)}</div>
        {ask.note && <div style={small}>{ask.note}</div>}
        {step === 2 && !ask.hubspot && <b>Are you sure? This is the second and last confirmation.</b>}
        {step === 2 && ask.hubspot && <label style={{ display: 'flex', gap: 8, alignItems: 'flex-start' }}><input type="checkbox" checked={seen} onChange={e => setSeen(e.target.checked)} style={{ marginTop: 3 }} /><span>I understand that everyone who uses our HubSpot will see this change.</span></label>}
        {step === 3 && ask.hubspot && <label style={{ display: 'grid', gap: 6 }}><span>To confirm, type <b>{ask.hubspot.type}</b></span><input autoFocus aria-label="Type the name to confirm" autoComplete="off" style={field} value={typed} onChange={e => setTyped(e.target.value)} /></label>}
        {err && <div role="alert" style={{ color: 'var(--red)' }}>{err}</div>}
        <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
          <Button type="button" variant="ghost" disabled={busy} onClick={onClose}>Cancel</Button>
          {step > 1 && <Button type="button" variant="ghost" disabled={busy} onClick={() => { setErr(''); setTyped(''); setStep(step - 1) }}>Back</Button>}
          <Button type="submit" variant={ask.hubspot ? 'red' : 'solid'} disabled={!ok}>{busy ? 'Working…' : last ? ask.action : 'Continue'}</Button>
        </div>
      </form>
    </dialog>
  )
}
