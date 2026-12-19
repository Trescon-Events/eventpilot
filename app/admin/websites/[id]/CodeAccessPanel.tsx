'use client'
import { useCallback, useEffect, useState } from 'react'
import { Card, Button, Badge, Toast } from '@/app/components/ui'

/* Who can edit the website's code. Add a person by GitHub username, choose what they may do, they get an invitation email from GitHub. No need to open GitHub. */
type Collab = { login: string; avatar: string; level: 'edit' | 'view' | 'admin'; locked: boolean }
type Invite = { id: number; login: string; level: 'edit' | 'view' | 'admin' }
type State = { repo?: string; ok?: boolean; collaborators?: Collab[]; invitations?: Invite[]; needsPermission?: boolean; notConfigured?: boolean; error?: string }
const LABEL = { edit: 'Can edit the site', view: 'Read only', admin: 'Owner / admin' } as const

export default function CodeAccessPanel({ eventId }: { eventId: string }) {
  const [st, setSt] = useState<State | null>(null)
  const [name, setName] = useState('')
  const [level, setLevel] = useState<'edit' | 'view'>('edit')
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [toast, setToast] = useState<{ text: string; type: 'success' | 'error' } | null>(null)
  const [reload, setReload] = useState(0)
  const refresh = useCallback(() => setReload(n => n + 1), [])

  useEffect(() => {
    let live = true
    fetch(`/api/events/website-admin/code-access?event_id=${eventId}`).then(r => r.json()).then(d => { if (live) setSt(d) }).catch(() => { if (live) setSt({ error: 'Could not load.' }) })
    return () => { live = false }
  }, [eventId, reload])

  async function save(login: string, lv: 'edit' | 'view', n?: string) {
    setBusy(true)
    const r = await fetch(`/api/events/website-admin/code-access?event_id=${eventId}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ github_username: login, level: lv, note: n }) })
    const d = await r.json().catch(() => ({}))
    setBusy(false)
    setToast({ text: r.ok ? (d.result === 'invited' ? `Invitation sent to ${login}. They must accept it (GitHub emails them).` : `${login} updated.`) : (d.error ?? 'Failed.'), type: r.ok ? 'success' : 'error' })
    if (r.ok) { setName(''); setNote(''); refresh() }
  }
  async function remove(login: string) {
    setBusy(true)
    const r = await fetch(`/api/events/website-admin/code-access?event_id=${eventId}&github_username=${encodeURIComponent(login)}`, { method: 'DELETE' })
    const d = await r.json().catch(() => ({}))
    setBusy(false)
    setToast({ text: r.ok ? `${login} removed.` : (d.error ?? 'Failed.'), type: r.ok ? 'success' : 'error' }); if (r.ok) refresh()
  }

  const input = { padding: '10px 12px', borderRadius: '8px', border: '1px solid var(--line, #2a3a44)', background: 'transparent', color: 'inherit', fontSize: '13px' } as const
  return (
    <Card padded>
      {toast && <Toast message={toast.text} type={toast.type} onClose={() => setToast(null)} />}
      <div style={{ fontWeight: 700 }}>Who can edit the website&apos;s code</div>
      <div style={{ fontSize: '13px', color: 'var(--ink3)', margin: '4px 0 12px' }}>
        The site lives in the GitHub repository {st?.repo ?? ''}. Add a person by their GitHub username; GitHub emails them an invitation. &quot;Can edit&quot; lets them commit and open pull requests; &quot;Read only&quot; lets them look. Owners cannot be changed here. Which files marketing may change on their own is set by the site&apos;s path rules (.github/marketing-paths.json in the repository, explained in MARKETING.md): a marketing pull request that only touches articles, page body text or images merges by itself after the build passes; anything else waits for an owner.
      </div>
      {!st && <div style={{ fontSize: '13px' }}>Loading…</div>}
      {st?.notConfigured && <div style={{ fontSize: '13px' }}><Badge color="amber">Not connected</Badge> The GitHub connection is not switched on on the server.</div>}
      {st?.needsPermission && <div style={{ fontSize: '13px', lineHeight: 1.5 }}><Badge color="amber">One-time approval needed</Badge> The &quot;DFS Website Admin&quot; GitHub app needs permission to manage who can access the repository. An owner of the GitHub organization approves it once (GitHub &rarr; the organization &rarr; Settings &rarr; GitHub Apps &rarr; DFS Website Admin &rarr; Permissions &rarr; Administration: read and write; then accept the request in the same place). Reload this tab afterwards.</div>}
      {st?.error && !st.needsPermission && <div style={{ fontSize: '13px' }}><Badge color="red">Problem</Badge> {st.error}</div>}
      {st?.ok && <>
        {(st.collaborators ?? []).map(c => (
          <div key={c.login} style={{ display: 'flex', gap: '10px', alignItems: 'center', fontSize: '13px', padding: '5px 0', flexWrap: 'wrap' }}>
            <strong>{c.login}</strong><span style={{ color: 'var(--ink3)' }}>{LABEL[c.level]}</span>
            {!c.locked && <>
              <Button variant="ghost" disabled={busy} onClick={() => save(c.login, c.level === 'edit' ? 'view' : 'edit')}>{c.level === 'edit' ? 'Make read only' : 'Let them edit'}</Button>
              <Button variant="ghost" disabled={busy} onClick={() => remove(c.login)}>Remove</Button></>}
          </div>))}
        {(st.invitations ?? []).map(v => (
          <div key={v.id} style={{ display: 'flex', gap: '10px', alignItems: 'center', fontSize: '13px', padding: '5px 0' }}>
            <strong>{v.login}</strong><Badge color="amber">Invitation pending</Badge><span style={{ color: 'var(--ink3)' }}>{LABEL[v.level]}</span>
            <Button variant="ghost" disabled={busy} onClick={() => remove(v.login)}>Cancel invitation</Button>
          </div>))}
        <div style={{ display: 'flex', gap: '8px', marginTop: '12px', flexWrap: 'wrap' }}>
          <input value={name} onChange={e => setName(e.target.value)} placeholder="GitHub username (not email)" style={{ ...input, flex: '1 1 220px' }} />
          <select value={level} onChange={e => setLevel(e.target.value as 'edit' | 'view')} style={{ ...input, flex: '0 0 190px' }}>
            <option value="edit">Can edit the site</option><option value="view">Read only</option>
          </select>
          <input value={note} onChange={e => setNote(e.target.value)} placeholder="Who is this? (optional, kept in the log)" style={{ ...input, flex: '1 1 220px' }} />
          <Button variant="teal" disabled={busy || !name.trim()} onClick={() => save(name.trim(), level, note)}>Send invitation</Button>
        </div>
      </>}
    </Card>
  )
}
