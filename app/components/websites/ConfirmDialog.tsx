'use client'
import { useEffect, useRef, useState } from 'react'
import { Rocket, Send, TriangleAlert } from 'lucide-react'
import { Button, Input } from '@/app/components/ui'

/* The last check before something that visitors will see: a warning sign, exactly what will happen, and (for the important ones) a word to type. The browser's own <dialog> keeps the keyboard
   inside, and Escape or Cancel closes it. Nothing happens until the last button is pressed. calm = an everyday change that can be taken back: no warning colours ('live' = it goes live now, 'send' = it goes to an approver). Mount it to open it. */
export default function ConfirmDialog({ title, effects, note, typeThis, action, calm, onConfirm, onCancel }: { title: string; effects: React.ReactNode[]; note?: React.ReactNode; typeThis?: string; action: string; calm?: 'live' | 'send'; onConfirm: () => void; onCancel: () => void }) {
  const ref = useRef<HTMLDialogElement>(null), [typed, setTyped] = useState('')
  useEffect(() => { const d = ref.current; if (d && !d.open) d.showModal(); return () => d?.close() }, [])
  const ready = !typeThis || typed.trim().toLowerCase() === typeThis.toLowerCase()
  return (
    <dialog ref={ref} aria-labelledby="confirm-title" onCancel={e => { e.preventDefault(); onCancel() }} style={{ margin: 'auto', width: 'min(560px, calc(100vw - 32px))', maxHeight: 'calc(100vh - 32px)', overflowY: 'auto', padding: 0, border: `1px solid var(--${calm ? 'teal' : 'red'})`, borderRadius: 18, background: 'var(--card)', color: 'var(--ink)', boxShadow: '0 0 0 100vmax color-mix(in srgb, var(--surface) 78%, transparent)' }}>
      <form onSubmit={e => { e.preventDefault(); if (ready) onConfirm() }} style={{ padding: 24, display: 'grid', gap: 14 }}>
        <div style={{ display: 'flex', gap: 14, alignItems: 'center' }}>{calm === 'send' ? <Send size={28} color="var(--teal)" aria-hidden style={{ flexShrink: 0 }} /> : calm ? <Rocket size={28} color="var(--teal)" aria-hidden style={{ flexShrink: 0 }} /> : <TriangleAlert size={38} color="var(--red)" aria-hidden style={{ flexShrink: 0 }} />}<div id="confirm-title" style={{ fontWeight: 800, fontSize: 18, lineHeight: 1.35 }}>{title}</div></div>
        <div style={{ fontWeight: 700, fontSize: 13.5 }}>{calm ? 'What changes' : 'What will happen'}</div>
        <ol style={{ margin: 0, paddingLeft: 20, display: 'grid', gap: 7, fontSize: 13.5, lineHeight: 1.55, listStyle: 'decimal', overflowWrap: 'anywhere' }}>{effects.map((e, i) => <li key={i}>{e}</li>)}</ol>
        {note && <div style={{ fontSize: 13, color: 'var(--ink3)', lineHeight: 1.55 }}>{note}</div>}
        {typeThis && <label style={{ display: 'grid', gap: 6, fontSize: 13.5 }}><span>To confirm, type <b>{typeThis}</b></span><Input value={typed} onChange={e => setTyped(e.target.value)} autoComplete="off" autoCapitalize="none" spellCheck={false} aria-label={`Type ${typeThis} to confirm`} /></label>}
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', justifyContent: 'flex-end' }}><Button variant="ghost" onClick={onCancel}>Cancel</Button><Button type="submit" variant={calm ? 'teal' : 'red'} disabled={!ready}>{action}</Button></div>
      </form>
    </dialog>)
}
