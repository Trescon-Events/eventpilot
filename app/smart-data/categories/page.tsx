'use client'
import { useCallback, useEffect, useState } from 'react'
import { Badge, Button, Card } from '@/app/components/ui'
import PageHeader from '@/app/components/PageHeader'
import { api, Err, field, small, td, th } from '@/app/components/smart-data/kit'

type Cat = { l1: string; l2: string; hubspot_l2: string | null; active: boolean }
export default function CategoriesPage() {
  const [d, setD] = useState<Cat[] | null>(null), [err, setErr] = useState(''), [msg, setMsg] = useState(''), [q, setQ] = useState(''), [l1, setL1] = useState(''), [l2, setL2] = useState(''), [edit, setEdit] = useState<{ l2: string; to: string; l1: string } | null>(null), [busy, setBusy] = useState(false)
  const load = useCallback(() => api<{ categories: Cat[] }>('/api/smart-data/categories').then(r => r.error ? setErr(r.error) : setD(r.categories)), [])
  useEffect(() => { void load() }, [load])
  async function send(b: Record<string, unknown>) {
    setErr(''); setMsg(''); setBusy(true)
    const r = await api<{ companies?: number }>('/api/smart-data/categories', b)
    setBusy(false)
    if (r.error) return setErr(r.error)
    setMsg(r.companies !== undefined ? `Saved. ${r.companies.toLocaleString('en-GB')} companies were updated.` : 'Saved.'); setEdit(null); if (b.action === 'add') setL2('')
    await load()
  }
  const shown = (d ?? []).filter(c => !q || `${c.l1} ${c.l2}`.toLowerCase().includes(q.toLowerCase())), l1s = [...new Set((d ?? []).map(c => c.l1))], merge = !!edit && edit.to !== edit.l2 && (d ?? []).some(c => c.l2 === edit.to)
  return (
    <div>
      <PageHeader eyebrow="Smart Data" title="Categories" description="The L1 and L2 list used on requests and companies. Changes apply everywhere in Smart Data. HubSpot's own list is not changed." />
      <div style={{ padding: 24, maxWidth: 980, display: 'grid', gap: 14 }}>
        <Err>{err}</Err>{msg && <Card padded color="teal">{msg}</Card>}
        <Card padded><div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}><b style={{ fontSize: 13 }}>Add</b><input style={field} list="l1s" placeholder="L1" value={l1} onChange={e => setL1(e.target.value)} /><datalist id="l1s">{l1s.map(x => <option key={x}>{x}</option>)}</datalist><input style={{ ...field, minWidth: 240 }} placeholder="New L2" value={l2} onChange={e => setL2(e.target.value)} /><Button disabled={busy || !l1.trim() || !l2.trim()} onClick={() => void send({ action: 'add', l1, l2 })}>Add</Button></div></Card>
        <input style={field} placeholder="Search" value={q} onChange={e => setQ(e.target.value)} />
        {!d && !err && <Card padded>Loading…</Card>}
        {d && <Card padded><table style={{ width: '100%', borderCollapse: 'collapse' }}><thead><tr><th style={th}>L1</th><th style={th}>L2</th><th style={th}>In HubSpot</th><th style={th} /></tr></thead>
          <tbody>{shown.map(c => edit?.l2 === c.l2 ? <tr key={c.l2}><td style={td}><input style={field} list="l1s" value={edit.l1} onChange={e => setEdit({ ...edit, l1: e.target.value })} /></td><td style={td} colSpan={2}><input style={{ ...field, width: '100%' }} value={edit.to} onChange={e => setEdit({ ...edit, to: e.target.value })} />{merge && <div style={small}>This L2 exists. The two will become one, and this cannot be undone.</div>}</td>
            <td style={td}><div style={{ display: 'flex', gap: 6 }}><Button disabled={busy || (edit.to === c.l2 && edit.l1 === c.l1)} onClick={() => void send(edit.to !== c.l2 ? { action: 'rename', l2: c.l2, to: edit.to } : { action: 'move', l2: c.l2, l1: edit.l1 })}>{merge ? 'Merge' : 'Save'}</Button><Button variant="ghost" onClick={() => setEdit(null)}>Close</Button></div></td></tr>
            : <tr key={c.l2} style={{ opacity: c.active ? 1 : 0.55 }}><td style={td}>{c.l1}</td><td style={td}>{c.l2}</td><td style={td}>{c.hubspot_l2 ? <Badge>Yes</Badge> : <Badge color="amber">No, cannot be sent</Badge>}</td><td style={td}><div style={{ display: 'flex', gap: 6 }}><Button variant="ghost" onClick={() => setEdit({ l2: c.l2, to: c.l2, l1: c.l1 })}>Change</Button><Button variant="ghost" disabled={busy} onClick={() => void send({ action: 'active', l2: c.l2, active: !c.active })}>{c.active ? 'Switch off' : 'Switch on'}</Button></div></td></tr>)}</tbody></table></Card>}
      </div>
    </div>
  )
}
