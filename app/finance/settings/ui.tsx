'use client'
/* Small shared bits for the Finance settings tabs (tokens only, no raw colours). */
import { useEffect, useState } from 'react'
import type { CSSProperties, ReactNode } from 'react'

export const box: CSSProperties = { border: '1px solid var(--border)', borderRadius: 10, background: 'var(--card)', padding: 16, marginBottom: 16 }
export const inputStyle: CSSProperties = { padding: '7px 10px', borderRadius: 8, border: '1px solid var(--border)', background: 'var(--card-hi)', color: 'var(--ink)', fontSize: 13, fontFamily: 'inherit' }
export const smallBtn: CSSProperties = { fontSize: 12, border: '1px solid var(--border)', borderRadius: 6, padding: '4px 10px', background: 'transparent', color: 'var(--ink)', cursor: 'pointer', fontFamily: 'inherit' }
export const row: CSSProperties = { display: 'flex', gap: 10, alignItems: 'center', fontSize: 13, padding: '6px 0', borderBottom: '1px solid var(--border)', flexWrap: 'wrap' }

export function Section({ title, hint, children }: { title: string; hint?: string; children: ReactNode }) {
  return (
    <div style={box}>
      <div style={{ fontWeight: 800, fontSize: 14, color: 'var(--ink)' }}>{title}</div>
      {hint && <div style={{ fontSize: 12, color: 'var(--ink3)', margin: '4px 0 12px' }}>{hint}</div>}
      {children}
    </div>
  )
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- the screens read many different response shapes
export async function api(url: string, method = 'GET', body?: unknown): Promise<{ ok: boolean; data: any; error?: string }> {  // eslint-disable-line @typescript-eslint/no-explicit-any
  try {
    const r = await fetch(url, { method, headers: body ? { 'Content-Type': 'application/json' } : undefined, body: body ? JSON.stringify(body) : undefined })
    const data = await r.json().catch(() => null)
    return { ok: r.ok, data, error: r.ok ? undefined : data?.error || `Error ${r.status}` }
  } catch { return { ok: false, data: null, error: 'Network error' } }
}

export type Person = { id: string; name: string; email: string; department?: string | null }

/** Type-to-search box for staff; calls onPick with the chosen person. Uses /api/finance/roles?q= (finance admins and Board). */
export function PersonPicker({ onPick, placeholder = 'Find a person (name or email)' }: { onPick: (p: Person) => void; placeholder?: string }) {
  const [q, setQ] = useState('')
  const [hits, setHits] = useState<Person[]>([])
  useEffect(() => {
    const t = setTimeout(async () => {
      if (q.trim().length < 2) { setHits([]); return }
      const r = await api(`/api/finance/roles?q=${encodeURIComponent(q.trim())}`)
      setHits(r.ok && Array.isArray(r.data) ? r.data : [])
    }, 250)
    return () => clearTimeout(t)
  }, [q])
  return (
    <div style={{ flex: '1 1 260px' }}>
      <input value={q} onChange={e => setQ(e.target.value)} placeholder={placeholder} style={{ ...inputStyle, width: '100%' }} />
      {hits.map(p => (
        <div key={p.id} onClick={() => { onPick(p); setQ(''); setHits([]) }} style={{ ...row, cursor: 'pointer' }}>
          <strong>{p.name}</strong><span style={{ color: 'var(--ink3)' }}>{p.email}{p.department ? ` · ${p.department}` : ''}</span>
        </div>
      ))}
    </div>
  )
}
