'use client'
import { useEffect, useState } from 'react'
import { Badge, Button, Card } from '@/app/components/ui'
import PageHeader from '@/app/components/PageHeader'
import { api, Err, field, td, th } from '@/app/components/smart-data/kit'

type Contact = { id: string; full_name: string; job_title: string; country: string; linkedin_url: string; enriched_at: string | null; company: { name: string; domain: string } | null; emails: { email: string; status: string; former: boolean }[]; phones: { phone: string; do_not_call: boolean }[] }
type Company = { id: string; name: string; domain: string; country: string; industry: string; size_range: string; l2: string[] }

export default function RecordsPage() {
  const [kind, setKind] = useState<'contacts' | 'companies'>('contacts'), [text, setText] = useState(''), [q, setQ] = useState(''), [page, setPage] = useState(0)
  const key = `kind=${kind}&page=${page}&q=${encodeURIComponent(q)}`, [d, setD] = useState<{ key: string; rows: unknown[]; more: boolean } | null>(null), [err, setErr] = useState('')
  useEffect(() => { let on = true; void api<{ rows: unknown[]; more: boolean }>(`/api/smart-data/records?${key}`).then(r => { if (!on) return; if (r.error) setErr(r.error); else { setErr(''); setD({ key, ...r }) } }); return () => { on = false } }, [key])
  const ready = d?.key === key
  return (
    <div>
      <PageHeader eyebrow="Smart Data" title="Records" description="Contacts and companies held here. They are reused before any credit is spent." />
      <div style={{ padding: 24, display: 'grid', gap: 14 }}>
        <form style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }} onSubmit={e => { e.preventDefault(); setPage(0); setQ(text.trim()) }}>
          <Button variant={kind === 'contacts' ? 'solid' : 'ghost'} onClick={() => { setKind('contacts'); setPage(0) }}>Contacts</Button><Button variant={kind === 'companies' ? 'solid' : 'ghost'} onClick={() => { setKind('companies'); setPage(0) }}>Companies</Button>
          <input style={{ ...field, minWidth: 300 }} value={text} onChange={e => setText(e.target.value)} placeholder={kind === 'contacts' ? 'Name, email or LinkedIn link' : 'Name or website'} /><Button type="submit" variant="ghost">Search</Button>
        </form>
        <Err>{err}</Err>
        {!err && !ready && <Card padded>Loading…</Card>}
        {ready && <Card padded>{!d.rows.length ? 'Nothing found.' : <div style={{ overflowX: 'auto' }}><table style={{ width: '100%', borderCollapse: 'collapse' }}>
          <thead><tr>{(kind === 'contacts' ? ['Name', 'Title', 'Company', 'Country', 'Email', 'Phone', 'Checked'] : ['Name', 'Website', 'Country', 'Industry', 'Employees', 'L2']).map(h => <th key={h} style={th}>{h}</th>)}</tr></thead>
          <tbody>{kind === 'contacts' ? (d.rows as Contact[]).map(c => <tr key={c.id}>
            <td style={td}>{c.linkedin_url ? <a href={c.linkedin_url} target="_blank" rel="noreferrer">{c.full_name}</a> : c.full_name}</td><td style={td}>{c.job_title}</td><td style={td}>{c.company?.name}</td><td style={td}>{c.country}</td>
            <td style={td}>{c.emails.map(e => <div key={e.email}>{e.email} {e.former ? <Badge color="grey">former job</Badge> : e.status === 'invalid' ? <Badge color="red">does not work</Badge> : e.status === 'unknown' && <Badge color="grey">not confirmed yet</Badge>}</div>)}</td>
            <td style={td}>{c.phones.map(p => <div key={p.phone}>{p.phone}{p.do_not_call && <Badge color="red">do not call</Badge>}</div>)}</td><td style={td}>{c.enriched_at?.slice(0, 10).split('-').reverse().join('/') ?? '—'}</td>
          </tr>) : (d.rows as Company[]).map(c => <tr key={c.id}><td style={td}>{c.name}</td><td style={td}>{c.domain}</td><td style={td}>{c.country}</td><td style={td}>{c.industry}</td><td style={td}>{c.size_range}</td><td style={td}>{c.l2?.join('; ')}</td></tr>)}</tbody>
        </table></div>}</Card>}
        {ready && (page > 0 || d.more) && <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}><Button variant="ghost" disabled={!page} onClick={() => setPage(page - 1)}>Previous</Button><span style={{ fontSize: 13 }}>Page {page + 1}</span><Button variant="ghost" disabled={!d.more} onClick={() => setPage(page + 1)}>Next</Button></div>}
      </div>
    </div>
  )
}
