'use client'
import { useEffect, useRef, useState } from 'react'
import { Button } from '@/app/components/ui'

/* Password vault controls for one mailbox. Setting a password is typed by a person here; revealing needs a reason, is logged, and the value hides itself after 30 seconds. */
const inp = { padding: '6px 10px', borderRadius: 6, border: '1px solid var(--border, #d1d5db)' } as const
export default function VaultPanel({ mailboxId, enabled, hasEntry, onChange }: { mailboxId: string; enabled: boolean; hasEntry: boolean; onChange: () => void }) {
  const [mode, setMode] = useState<'' | 'set' | 'reveal'>(''); const [text, setText] = useState(''); const [msg, setMsg] = useState(''); const [shown, setShown] = useState('')
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current) }, [])
  async function call(url: string, body: object) { return fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).then(r => r.json()).catch(() => ({ error: 'Failed.' })) }
  if (!enabled) return <div style={{ fontSize: 12, color: 'var(--ink3)' }}>Password vault is off until its encryption key is set.</div>
  return (
    <div style={{ fontSize: 13 }}>
      <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
        <span>{hasEntry ? 'Password saved' : 'No password saved'}</span>
        <Button variant="ghost" onClick={() => { setMode(mode === 'set' ? '' : 'set'); setText(''); setMsg('') }}>{hasEntry ? 'Replace' : 'Save password'}</Button>
        {hasEntry && <Button variant="ghost" onClick={() => { setMode(mode === 'reveal' ? '' : 'reveal'); setText(''); setMsg(''); setShown('') }}>Reveal</Button>}
      </div>
      {mode === 'set' && <div style={{ display: 'flex', gap: 8, marginTop: 6 }}>
        <input type="password" autoComplete="new-password" style={{ ...inp, flex: 1 }} placeholder="Mailbox password" value={text} onChange={e => setText(e.target.value)} />
        <Button variant="teal" onClick={async () => { const r = await call('/api/marketing/email-senders/vault', { mailbox_id: mailboxId, password: text }); setText(''); if (r.error) setMsg(r.error); else { setMode(''); setMsg('Saved (encrypted).'); onChange() } }}>Save</Button>
      </div>}
      {mode === 'reveal' && !shown && <div style={{ display: 'flex', gap: 8, marginTop: 6 }}>
        <input style={{ ...inp, flex: 1 }} placeholder="Why do you need it? (logged)" value={text} onChange={e => setText(e.target.value)} />
        <Button variant="teal" onClick={async () => { const r = await call('/api/marketing/email-senders/vault/reveal', { mailbox_id: mailboxId, reason: text }); if (r.error) setMsg(r.error); else { setShown(r.password); setMsg(''); timer.current = setTimeout(() => { setShown(''); setMode('') }, 30000) } }}>Reveal</Button>
      </div>}
      {shown && <div style={{ marginTop: 6 }}><code style={{ background: 'var(--bg2)', padding: '4px 8px', borderRadius: 4, userSelect: 'all' }}>{shown}</code> <span style={{ color: 'var(--ink3)' }}>hides in 30 seconds · this reveal was logged</span></div>}
      {msg && <div style={{ marginTop: 4, color: msg.startsWith('Saved') ? 'var(--teal)' : 'crimson' }}>{msg}</div>}
    </div>)
}
