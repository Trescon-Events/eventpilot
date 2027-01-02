'use client'
import { Fragment, Suspense, useMemo, useState } from 'react'
import Link from 'next/link'
import { useSearchParams } from 'next/navigation'
import PageHeader from '@/app/components/PageHeader'
import { Button, Card, Input, Select } from '@/app/components/ui'
import { dim, niceDate } from '@/app/components/websites/Attention'
import { useKeys } from '@/app/components/keys/KeysShell'
import { Expires, GRID, NotRead, WRAP } from '@/app/components/keys/parts'
import { CREDENTIALS } from '@/app/lib/registry/credentials'
import { KEYS_ROOT, ONLY, byGroup, canRenew, filterKeys, isOnly, type Only } from '@/app/lib/registry/keys-view'

/* All keys as one compact table, grouped by what they are for. Details and steps are on the page of each key. */
function List() {
  const { now, loading, failed, dates, usage, rotations, renew, owner } = useKeys(), from = useSearchParams(), groups = useMemo(() => byGroup(CREDENTIALS).map(g => g.group), [])
  const start = from.get('group') ?? '', first = from.get('only')
  const [q, setQ] = useState(''), [group, setGroup] = useState(groups.includes(start) ? start : 'all'), [module, setModule] = useState('all'), [only, setOnly] = useState<Only>(isOnly(first) ? first : 'all')
  const modules = useMemo(() => [...new Set(Object.values(usage).flat())].sort(), [usage]), shown = filterKeys(CREDENTIALS, { q, group, module, only }, dates ?? {}, usage, now)
  const needsDates = !dates && (only === 'due' || only === 'none'), clear = () => { setQ(''); setGroup('all'); setModule('all'); setOnly('all') }
  const th: React.CSSProperties = { padding: 8, fontWeight: 600 }
  return (
    <div style={GRID}>
      {failed && <NotRead owner={owner} />}
      <Card padded>
        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
          <div style={{ flex: '2 1 240px', minWidth: 0 }}><Input aria-label="Search" value={q} onChange={e => setQ(e.target.value)} placeholder="Search by name, login or variable" /></div>
          <div style={{ flex: '1 1 180px' }}><Select aria-label="What it is for" value={group} onChange={e => setGroup(e.target.value)}><option value="all">For everything</option>{groups.map(g => <option key={g} value={g}>{g}</option>)}</Select></div>
          <div style={{ flex: '1 1 180px' }}><Select aria-label="Used by" value={module} onChange={e => setModule(e.target.value)}><option value="all">Used by any module</option>{modules.map(m => <option key={m} value={m}>{m}</option>)}</Select></div>
        </div>
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center', margin: '12px 0 4px' }}>
          {(Object.keys(ONLY) as Only[]).map(k => <button key={k} onClick={() => setOnly(k)} aria-pressed={only === k} style={{ padding: '5px 12px', borderRadius: 14, border: '1px solid var(--border)', background: only === k ? 'var(--teal)' : 'transparent', color: only === k ? 'var(--surface)' : 'var(--ink2)', fontSize: 12.5, fontWeight: 600, cursor: 'pointer', fontFamily: 'inherit' }}>{ONLY[k]}</button>)}
          <span role="status" style={{ ...dim, marginLeft: 'auto' }}>{loading ? 'Loading…' : needsDates ? 'The dates could not be read' : `${shown.length} of ${CREDENTIALS.length}`}</span>
        </div>
        {loading ? null : needsDates ? <div style={{ ...dim, padding: '12px 0' }}>EventPilot can’t tell which keys these are until the dates can be read again.</div> : shown.length === 0 ? <div style={{ display: 'flex', gap: 12, alignItems: 'center', padding: '12px 0', fontSize: 13.5 }}>{only === 'due' && !q && group === 'all' && module === 'all' ? 'No key has to be renewed soon.' : 'Nothing matches.'} <Button variant="ghost" onClick={clear}>Show all</Button></div> : (
          <div style={{ overflowX: 'auto' }}>
            <table style={{ width: '100%', minWidth: 720, borderCollapse: 'collapse', fontSize: 13.5 }}>
              <thead><tr style={{ textAlign: 'left', color: 'var(--ink3)', fontSize: 12.5 }}><th style={th}>Key</th><th style={th}>Used by</th><th style={th}>Expires</th><th style={th}>Last renewed</th><th style={th} aria-label="Action" /></tr></thead>
              <tbody>{byGroup(shown).map(g => <Fragment key={g.group}>
                <tr><th colSpan={5} scope="colgroup" style={{ textAlign: 'left', padding: '16px 8px 6px', fontSize: 11, fontWeight: 800, letterSpacing: 1, textTransform: 'uppercase', color: 'var(--ink4)' }}>{g.group} · {g.keys.length}</th></tr>
                {g.keys.map(c => (
                  <tr key={c.id} style={{ borderTop: '1px solid var(--border-light)' }}>
                    <td style={{ padding: 8, width: '38%' }}><Link href={`${KEYS_ROOT}/all/${c.id}`} style={{ fontWeight: 700, color: 'var(--teal)', textDecoration: 'none' }}>{c.platform}</Link></td>
                    <td style={{ padding: 8, color: 'var(--ink2)' }}>{usage[c.id].join(', ')}</td>
                    <td style={{ padding: 8 }}><Expires e={dates?.[c.id]} now={now} known={!!dates} fixed={!canRenew(c)} /></td>
                    <td style={{ padding: 8, color: 'var(--ink3)', whiteSpace: 'nowrap' }}>{!rotations ? '–' : rotations[c.id] ? niceDate(rotations[c.id].at) : 'Not recorded'}</td>
                    <td style={{ padding: 8, textAlign: 'right' }}>{owner && canRenew(c) && <Button variant="ghost" onClick={() => renew(c)}>Renew</Button>}</td>
                  </tr>))}
              </Fragment>)}</tbody>
            </table>
          </div>)}
      </Card>
    </div>)
}
export default function AllKeysPage() {
  return <div style={WRAP}><PageHeader eyebrow="Admin settings · Keys & Credentials" title="All keys" description="Click a name to see who owns it, where it is kept and how to renew it." /><Suspense fallback={null}><List /></Suspense></div>
}
