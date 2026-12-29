'use client'
import { useRef, useState } from 'react'
import { Badge, Button, Card, type BadgeColor } from '@/app/components/ui'
import { COLUMNS, fromText, guessColumns, toRows, type ListKind } from '@/app/lib/smart-data/read-list'
import { SIDE_LABEL, STAGE_LABEL, type Side, type Stage } from '@/app/lib/smart-data/request-flow'

export const field = { padding: '7px 9px', borderRadius: 8, border: '1px solid var(--border-light)', background: 'var(--card)', color: 'var(--ink)', fontSize: 13 } as const
export const small = { fontSize: 12.5, color: 'var(--ink3)' } as const
export const th = { textAlign: 'left', padding: '6px 10px 6px 0', color: 'var(--ink3)', fontWeight: 600, fontSize: 12.5 } as const
export const td = { padding: '8px 10px 8px 0', borderTop: '1px solid var(--border-light)', fontSize: 13, verticalAlign: 'top' } as const

/** Every call ends in either the answer or a sentence to show. */
export async function api<T>(url: string, body?: unknown): Promise<T & { error?: string }> {
  try {
    const r = await fetch(url, body === undefined ? undefined : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
    const j = await r.json().catch(() => null)
    return j ?? { error: 'The answer could not be read. Try again.' }
  } catch { return { error: 'No connection. Try again.' } as T & { error: string } }
}
export function StageBadge({ stage, side }: { stage: Stage; side: Side | null }) {
  const c: BadgeColor = side === 'cancelled' ? 'grey' : side ? 'amber' : stage === 'delivered' ? 'teal' : 'purple'
  return <Badge color={c}>{side === 'cancelled' ? SIDE_LABEL[side] : side ? `${SIDE_LABEL[side]}: ${STAGE_LABEL[stage]}` : STAGE_LABEL[stage]}</Badge>
}
export const Label = ({ text, hint, children }: { text: string; hint?: string; children: React.ReactNode }) => (
  <div style={{ display: 'grid', gap: 5 }}><b style={{ fontSize: 13 }}>{text}</b>{hint && <span style={small}>{hint}</span>}{children}</div>
)
/** Several values: from a list, or typed freely when there is none. */
export function Many({ value, onChange, options, placeholder }: { value: string[]; onChange: (v: string[]) => void; options?: string[]; placeholder: string }) {
  const [t, setT] = useState('')
  const add = (raw: string) => { const v = raw.split(/[,;\n]/).map(x => x.trim()).filter(x => x && !value.includes(x)); if (v.length) onChange([...value, ...new Set(v)]); setT('') }
  return (
    <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
      {value.map(v => <button key={v} type="button" aria-label={`Remove ${v}`} onClick={() => onChange(value.filter(x => x !== v))} style={{ ...field, padding: '4px 9px', cursor: 'pointer' }}>{v} ✕</button>)}
      {options ? <select aria-label={placeholder} style={{ ...field, maxWidth: 320 }} value="" onChange={e => { if (e.target.value) onChange([...value, e.target.value]) }}><option value="">{placeholder}</option>{options.filter(o => !value.includes(o)).map(o => <option key={o}>{o}</option>)}</select>
        : <input aria-label={placeholder} style={{ ...field, minWidth: 260 }} value={t} placeholder={placeholder} onChange={e => setT(e.target.value)} onBlur={() => add(t)} onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); add(t) } }} />}
    </div>
  )
}

/** Reads an Excel or CSV file, or pasted rows, and lets the person correct which column is which before using it. */
export function ListInput({ kind, onUse, useLabel }: { kind: ListKind; onUse: (rows: Record<string, string>[]) => void | Promise<void>; useLabel: string }) {
  const [raw, setRaw] = useState<unknown[][] | null>(null), [header, setHeader] = useState(true), [cols, setCols] = useState<string[]>([])
  const [text, setText] = useState(''), [err, setErr] = useState(''), [busy, setBusy] = useState(false), input = useRef<HTMLInputElement>(null)
  const take = (rows: unknown[][]) => {
    const full = rows.filter(r => r.some(c => String(c ?? '').trim()))
    if (!full.length) return setErr('This list is empty.')
    if (full.length > 10_001) return setErr('One list can hold up to 10,000 rows. Split it.')
    const g = guessColumns(full, kind)
    setErr(''); setRaw(full); setHeader(g.header); setCols(g.columns)
  }
  async function file(f: File) {
    try {
      const XLSX = await import('xlsx'), book = XLSX.read(await f.arrayBuffer(), { type: 'array', dense: true })
      const sheets = book.SheetNames.map(s => XLSX.utils.sheet_to_json<unknown[]>(book.Sheets[s], { header: 1, raw: false, defval: '' }))
      take(sheets.sort((a, b) => b.length - a.length)[0] ?? [])
      if (book.SheetNames.length > 1) setErr(`This file has ${book.SheetNames.length} sheets. The longest one was read.`)
    } catch { setErr('This file could not be read. Save it as .xlsx or .csv and try again.') }
  }
  const rows = raw ? toRows(raw, header, cols) : []
  if (!raw) return (
    <div style={{ display: 'grid', gap: 8 }}>
      <textarea aria-label="Paste rows" style={{ ...field, minHeight: 84, width: '100%' }} value={text} onChange={e => setText(e.target.value)} placeholder={kind === 'people' ? 'Paste LinkedIn links, one per line, or rows copied from a sheet' : 'Paste company names or websites, one per line, or rows copied from a sheet'} />
      <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
        <Button variant="ghost" disabled={!text.trim()} onClick={() => take(fromText(text))}>Read these rows</Button>
        <Button variant="ghost" onClick={() => input.current?.click()}>Choose an Excel or CSV file</Button>
        <input ref={input} hidden type="file" accept=".xlsx,.xls,.csv" onChange={e => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void file(f) }} />
      </div>
      {err && <span style={{ color: 'var(--red)', fontSize: 13 }}>{err}</span>}
    </div>
  )
  const names = COLUMNS[kind]
  return (
    <div style={{ display: 'grid', gap: 8 }}>
      {err && <span style={small}>{err}</span>}
      <label style={{ ...small, display: 'flex', gap: 6 }}><input type="checkbox" checked={header} onChange={e => setHeader(e.target.checked)} />The first row is headings</label>
      <div style={{ overflowX: 'auto' }}><table style={{ borderCollapse: 'collapse' }}>
        <thead><tr>{cols.map((c, i) => <th key={i} style={th}><select aria-label={`Column ${i + 1}`} style={{ ...field, padding: '4px 6px' }} value={c} onChange={e => setCols(cols.map((x, j) => j === i ? e.target.value : x === e.target.value ? '' : x))}><option value="">Not used</option>{Object.entries(names).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></th>)}</tr></thead>
        <tbody>{raw.slice(0, 4).map((r, i) => <tr key={i} style={{ opacity: header && i === 0 ? 0.55 : 1 }}>{cols.map((_, j) => <td key={j} style={{ ...td, maxWidth: 220, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{String(r[j] ?? '')}</td>)}</tr>)}</tbody>
      </table></div>
      <div style={{ display: 'flex', gap: 8 }}>
        <Button disabled={busy || !rows.length || !cols.some(Boolean)} onClick={async () => { setBusy(true); try { await onUse(rows) } finally { setBusy(false) } setRaw(null); setText('') }}>{busy ? 'Working…' : `${useLabel} (${rows.length.toLocaleString('en-GB')})`}</Button>
        <Button variant="ghost" disabled={busy} onClick={() => setRaw(null)}>Start again</Button>
      </div>
    </div>
  )
}
export const Err = ({ children }: { children?: string }) => children ? <Card padded color="red"><span role="alert">{children}</span></Card> : null
