'use client'
import { useEffect, useRef, useState } from 'react'
import { Button } from '@/app/components/ui'
import { HUB_KINDS, type HubKind } from '@/app/lib/smart-data/hubspot-fields'
import { field, small } from './kit'

export interface Form { title: string; about: string; label: string; start: string; rename?: true; /** the kinds a new HubSpot field may have here */ kinds?: HubKind[]; next: (v: { label: string; kind: HubKind; options: string[] }) => void }
/** The first step of making or renaming a field: its name, and for HubSpot what kind it is. Nothing is saved from here. */
export function FieldForm({ form, onClose }: { form: Form; onClose: () => void }) {
  const box = useRef<HTMLDialogElement>(null), [label, setLabel] = useState(form.start), [kind, setKind] = useState<HubKind>(form.kinds?.[0] ?? 'text'), [text, setText] = useState('')
  useEffect(() => { const d = box.current; if (d && !d.open) d.showModal(); return () => d?.close() }, [])
  const name = label.replace(/\s+/g, ' ').trim(), options = [...new Set(text.split('\n').map(x => x.replace(/\s+/g, ' ').trim()).filter(Boolean))], ok = name.length >= 2 && name.length <= 80 && !(form.rename && name === form.start.trim()) && (kind !== 'select' || !form.kinds || options.length > 0)
  return (
    <dialog ref={box} aria-label={form.title} onCancel={e => { e.preventDefault(); onClose() }} style={{ width: 'min(520px, 92vw)', margin: 'auto', padding: 0, borderRadius: 14, border: '1px solid var(--border)', background: 'var(--card)', color: 'var(--ink)' }}>
      <form onSubmit={e => { e.preventDefault(); if (ok) form.next({ label: name, kind, options: kind === 'select' ? options : [] }) }} style={{ display: 'grid', gap: 14, padding: 22, fontSize: 13.5 }}>
        <b style={{ fontSize: 16 }}>{form.title}</b><span style={small}>{form.about}</span>
        <label style={{ display: 'grid', gap: 6 }}><b>{form.label}</b><input autoFocus aria-label={form.label} autoComplete="off" maxLength={80} style={field} value={label} onChange={e => setLabel(e.target.value)} /></label>
        {form.kinds && <label style={{ display: 'grid', gap: 6 }}><b>Kind of field</b><select aria-label="Kind of field" style={field} value={kind} onChange={e => setKind(e.target.value as HubKind)}>{form.kinds.map(k => <option key={k} value={k}>{HUB_KINDS[k][2]}</option>)}</select><span style={small}>The kind is hard to change once the field holds data.</span></label>}
        {form.kinds && kind === 'select' && <label style={{ display: 'grid', gap: 6 }}><b>Choices, one per line</b><textarea aria-label="Choices, one per line" style={{ ...field, minHeight: 110 }} value={text} onChange={e => setText(e.target.value)} /></label>}
        <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}><Button variant="ghost" onClick={onClose}>Cancel</Button><Button type="submit" variant="solid" disabled={!ok}>Next</Button></div>
      </form>
    </dialog>
  )
}
