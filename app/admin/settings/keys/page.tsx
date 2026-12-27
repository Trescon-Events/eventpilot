'use client'

import { useEffect, useMemo, useState } from 'react'
import PageHeader from '@/app/components/PageHeader'
import { Card, Button, Badge, Input, Select, Toast } from '@/app/components/ui'
import type { BadgeColor } from '@/app/components/ui'
import { CREDENTIALS, RETIRED_VARS, type RotateMode, type CredentialStore } from '@/app/lib/registry/credentials'
import { pasteTargets } from '@/app/lib/registry/credential-paste'
import { statusOf, daysLeft, type ExpiryStatus } from '@/app/lib/registry/expiry'
import { SUBSCRIPTIONS, BILLING_WARNINGS } from '@/app/lib/registry/subscriptions'

/* Keys & Credentials (2026-10-22) — the checklist for "rotate everything" day.
   Every platform/key the app depends on, with the direct console URL and the
   login that owns it, so nobody hunts through Google/Cloudflare accounts again.
   The list itself is code (app/lib/registry/credentials.ts) and is enforced in CI
   (`npm run check:keys`); this page only adds the "last rotated" log.
   NO secret values are stored or shown here — names, links and dates only. */

const MODE: Record<RotateMode, { label: string; color: BadgeColor; hint: string }> = {
  'old-stays': { label: 'Safe: old key stays', color: 'teal', hint: 'Create the new one first; the old one keeps working until you delete it.' },
  'old-dies': { label: 'Old dies at once', color: 'amber', hint: 'Regenerating kills the old value immediately — have Railway ready.' },
  'must-match': { label: 'Change in 2+ places', color: 'purple', hint: 'Must be updated in more than one system at the same moment.' },
  none: { label: 'No rotation', color: 'grey', hint: 'The platform cannot rotate this — read the note.' },
}

const STORE_LABEL: Record<CredentialStore, string> = {
  railway: 'Railway', 'github-actions': 'GitHub Actions', database: 'Database', external: 'Other system',
}

const EXP: Record<ExpiryStatus, { label: string; color: BadgeColor }> = {
  none: { label: 'No expiry date set', color: 'grey' }, ok: { label: 'OK', color: 'teal' },
  soon: { label: 'Due soon', color: 'amber' }, urgent: { label: 'Renew now', color: 'amber' }, expired: { label: 'Expired', color: 'purple' },
}
type Expiry = { expiresOn: string | null; source: string; checkedAt: string | null }
type Rotation = { at: string; by: string | null; note: string | null }

export default function KeysAndCredentialsPage() {
  const [rotations, setRotations] = useState<Record<string, Rotation>>({})
  const [historyAvailable, setHistoryAvailable] = useState(true)
  const [dates, setDates] = useState<Record<string, Expiry>>({})
  const [usage, setUsage] = useState<Record<string, string[]>>({})
  const [mod, setMod] = useState('all')
  const [mk, setMk] = useState<Record<string, { stored: boolean; updatedAt: string | null; hasPrevious: boolean; railwaySet: boolean }>>({})
  const [paste, setPaste] = useState<Record<string, string>>({})
  const [draft, setDraft] = useState<Record<string, string>>({})
  const [q, setQ] = useState('')
  const [group, setGroup] = useState('all')
  const [saving, setSaving] = useState<string | null>(null)
  const [msg, setMsg] = useState<{ text: string; ok: boolean } | null>(null)

  useEffect(() => {
    fetch('/api/admin/credentials')
      .then(r => r.json())
      .then(d => { setRotations(d.rotations ?? {}); setHistoryAvailable(d.historyAvailable !== false) })
      .catch(() => setHistoryAvailable(false))
  }, [])

  useEffect(() => {
    fetch('/api/admin/credentials/expiry').then(r => r.json()).then(d => { setDates(d.dates ?? {}); setUsage(d.usage ?? {}) }).catch(() => {})
  }, [])

  const loadMk = () => fetch('/api/admin/credentials/key').then(r => r.json()).then(d => setMk(d.status ?? {})).catch(() => {})
  useEffect(() => { loadMk() }, [])

  async function keyCall(id: string, method: 'PUT' | 'POST', body: Record<string, string>) {
    setSaving(id); setMsg(null)
    try {
      const res = await fetch('/api/admin/credentials/key', { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id, ...body }) })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(data.error || 'Could not save.')
      setPaste(p => ({ ...p, [id]: '' })); setMsg({ text: data.message || 'Saved.', ok: true }); await loadMk()
    } catch (e) { setMsg({ text: e instanceof Error ? e.message : 'Could not save.', ok: false }) } finally { setSaving(null) }
  }

  async function saveDate(id: string) {
    setSaving(id); setMsg(null)
    try {
      const v = draft[id] ?? dates[id]?.expiresOn ?? ''
      const res = await fetch('/api/admin/credentials/expiry', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id, expiresOn: v || null }) })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(data.error || 'Could not save.')
      setDates(d => ({ ...d, [id]: { expiresOn: v || null, source: 'manual', checkedAt: null } }))
      setMsg({ text: 'Expiry date saved.', ok: true })
    } catch (e) { setMsg({ text: e instanceof Error ? e.message : 'Could not save.', ok: false }) } finally { setSaving(null) }
  }

  const modules = useMemo(() => Array.from(new Set(Object.values(usage).flat())).sort(), [usage])
  const attention = useMemo(() => CREDENTIALS.filter(c => ['soon', 'urgent', 'expired'].includes(statusOf(dates[c.id]?.expiresOn, new Date()))), [dates])

  const groups = useMemo(() => Array.from(new Set(CREDENTIALS.map(c => c.group))), [])

  const rows = useMemo(() => {
    const needle = q.trim().toLowerCase()
    return CREDENTIALS.filter(c => {
      if (group !== 'all' && c.group !== group) return false
      if (mod !== 'all' && !(usage[c.id] ?? []).includes(mod)) return false
      if (!needle) return true
      return [c.platform, c.what, c.login, ...c.vars].join(' ').toLowerCase().includes(needle)
    })
  }, [q, group, mod, usage])

  async function markRotated(id: string) {
    setSaving(id); setMsg(null)
    try {
      const res = await fetch('/api/admin/credentials', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(data.error || 'Could not save.')
      setRotations(r => ({ ...r, [id]: { at: new Date().toISOString(), by: 'You', note: null } }))
    } catch (e) {
      setMsg({ text: e instanceof Error ? e.message : 'Could not save.', ok: false })
    } finally {
      setSaving(null)
    }
  }

  return (
    <div style={{ minHeight: '100vh', background: 'var(--surface)' }}>
      <PageHeader
        eyebrow="Admin Settings"
        title="Keys & Credentials"
        description="Every platform and key EventPilot depends on — where it lives, which login owns it, and the direct link to rotate it. Names and links only; no secret values are stored here."
      />

      <div style={{ padding: '24px 32px', maxWidth: '980px', display: 'flex', flexDirection: 'column', gap: '14px' }}>
        <Card padded>
          <div style={{ fontSize: '13px', color: 'var(--ink2)', lineHeight: 1.7 }}>
            <strong>Rotation day, in order:</strong> create the new key (never delete the old one first) → put it in Railway
            (and any &quot;also set in&quot; place) → deploy → check the feature works → only then delete the old key → press
            <em> Mark rotated</em>. Anything marked <em>Old dies at once</em> or <em>Change in 2+ places</em> needs Railway open first.
            <br />
            <span style={{ color: 'var(--ink3)' }}>
              Adding a new platform or secret anywhere in the app? Add it to <code>app/lib/registry/credentials.ts</code> in the same
              change — CI (<code>npm run check:keys</code>) fails if a secret env var is missing from the list.
            </span>
          </div>
        </Card>

        {attention.length > 0 && (
          <Card padded>
            <div style={{ fontSize: '14px', fontWeight: 800, color: 'var(--amber)', marginBottom: '6px' }}>Needs renewing ({attention.length})</div>
            {attention.map(c => {
              const n = daysLeft(dates[c.id].expiresOn!, new Date())
              return <div key={c.id} style={{ fontSize: '12.5px', lineHeight: 1.7 }}><strong>{c.platform}</strong>: {n < 0 ? 'expired' : `${n} day${n === 1 ? '' : 's'} left`} · {(usage[c.id] ?? []).join(', ')}</div>
            })}
          </Card>
        )}

        <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap' }}>
          <div style={{ flex: '0 1 220px' }}>
            <Select value={mod} onChange={e => setMod(e.target.value)}>
              <option value="all">All modules</option>
              {modules.map(m => <option key={m} value={m}>{m}</option>)}
            </Select>
          </div>
          <div style={{ flex: '1 1 260px', minWidth: 0 }}>
            <Input value={q} onChange={e => setQ(e.target.value)} placeholder="Search platform, variable name or login…" />
          </div>
          <div style={{ flex: '0 1 240px' }}>
            <Select value={group} onChange={e => setGroup(e.target.value)}>
              <option value="all">All groups</option>
              {groups.map(g => <option key={g} value={g}>{g}</option>)}
            </Select>
          </div>
        </div>

        {!historyAvailable && (
          <div style={{ fontSize: '12.5px', color: 'var(--amber)' }}>
            &quot;Last rotated&quot; history isn&apos;t available yet — run supabase/credentials_rotation_migration.sql to enable it. The list below works without it.
          </div>
        )}
        {msg && <Toast message={msg.text} type={msg.ok ? 'success' : 'error'} onClose={() => setMsg(null)} />}

        {rows.map(c => {
          const mode = MODE[c.mode]
          const rot = rotations[c.id]
          return (
            <Card key={c.id} padded>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '12px', flexWrap: 'wrap' }}>
                <div style={{ minWidth: 0 }}>
                  <div style={{ fontSize: '15px', fontWeight: 800, color: 'var(--ink)' }}>{c.platform}</div>
                  <div style={{ fontSize: '12.5px', color: 'var(--ink3)', lineHeight: 1.6, marginTop: '2px' }}>{c.what}</div>
                </div>
                <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
                  <Badge color="grey">{c.group}</Badge>
                  <Badge color={EXP[statusOf(dates[c.id]?.expiresOn, new Date())].color}>{EXP[statusOf(dates[c.id]?.expiresOn, new Date())].label}</Badge>
                  <span title={mode.hint}><Badge color={mode.color}>{mode.label}</Badge></span>
                </div>
              </div>

              {c.vars.length > 0 && (
                <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap', marginTop: '10px' }}>
                  {c.vars.map(v => (
                    <code key={v} style={{ fontSize: '11.5px', padding: '2px 8px', borderRadius: '6px', background: 'var(--card-hi)', border: '1px solid var(--border)', color: 'var(--ink2)' }}>{v}</code>
                  ))}
                </div>
              )}

              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))', gap: '10px 20px', marginTop: '12px', fontSize: '12.5px', lineHeight: 1.6 }}>
                <div><span style={{ color: 'var(--ink4)', fontWeight: 700 }}>Used by</span><br /><span style={{ color: 'var(--ink)', fontWeight: 600 }}>{(usage[c.id] ?? ['Platform (shared)']).join(' · ')}</span></div>
                <div>
                  <span style={{ color: 'var(--ink4)', fontWeight: 700 }}>Expires on</span>{dates[c.id]?.source === 'auto' && <span style={{ color: 'var(--ink4)' }}> (read from the platform)</span>}<br />
                  <span style={{ display: 'inline-flex', gap: '6px', alignItems: 'center' }}>
                    <input type="date" value={draft[c.id] ?? dates[c.id]?.expiresOn ?? ''} onChange={e => setDraft(d => ({ ...d, [c.id]: e.target.value }))}
                      style={{ background: 'var(--card-hi)', color: 'var(--ink)', border: '1px solid var(--border)', borderRadius: '6px', padding: '3px 8px', fontSize: '12.5px' }} />
                    <Button variant="ghost" onClick={() => saveDate(c.id)} disabled={saving === c.id}>Save date</Button>
                  </span>
                </div>
                <div><span style={{ color: 'var(--ink4)', fontWeight: 700 }}>Sign in as</span><br /><span style={{ color: 'var(--ink)', fontWeight: 600 }}>{c.login}</span></div>
                <div><span style={{ color: 'var(--ink4)', fontWeight: 700 }}>Kept in</span><br />{c.stores.map(s => STORE_LABEL[s]).join(' · ')}</div>
                <div style={{ gridColumn: '1 / -1' }}><span style={{ color: 'var(--ink4)', fontWeight: 700 }}>How to rotate</span><br />{c.rotate}</div>
                {c.alsoSet && (
                  <div style={{ gridColumn: '1 / -1', color: 'var(--amber)' }}><strong>Also set in:</strong> {c.alsoSet}</div>
                )}
                {c.note && (
                  <div style={{ gridColumn: '1 / -1', color: 'var(--ink3)' }}><strong>Note:</strong> {c.note}</div>
                )}
              </div>

              {mk[c.id] !== undefined && (
                <div style={{ marginTop: '14px', padding: '12px', borderRadius: '8px', border: '1px solid var(--border)', background: 'var(--card-hi)' }}>
                  <div style={{ fontSize: '12.5px', fontWeight: 700, color: 'var(--ink)', marginBottom: '6px' }}>
                    2. Paste the new key here
                    <span style={{ fontWeight: 500, color: 'var(--ink3)' }}> · {mk[c.id].stored ? `Using the key stored in EventPilot (saved ${mk[c.id].updatedAt ? new Date(mk[c.id].updatedAt!).toLocaleDateString() : ''})` : mk[c.id].railwaySet ? 'Using the key from Railway' : 'No key set'}</span>
                  </div>
                  <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                    <div style={{ flex: '1 1 320px', minWidth: 0 }}>
                      <Input type="password" autoComplete="off" value={paste[c.id] ?? ''} onChange={e => setPaste(p => ({ ...p, [c.id]: e.target.value }))} placeholder="Paste the new key (stored encrypted, never shown again)" />
                    </div>
                    <Button variant="teal" onClick={() => keyCall(c.id, 'PUT', { value: paste[c.id] ?? '' })} disabled={saving === c.id || !(paste[c.id] ?? '').trim()}>{saving === c.id ? 'Checking…' : 'Save and check'}</Button>
                    {mk[c.id].hasPrevious && <Button variant="ghost" onClick={() => keyCall(c.id, 'POST', { action: 'restore' })} disabled={saving === c.id}>Restore previous key</Button>}
                  </div>
                  <div style={{ fontSize: '11.5px', color: 'var(--ink4)', marginTop: '6px', lineHeight: 1.5 }}>
                    Takes effect immediately, with no Railway change and no redeploy. The Railway value stays as a backup. Parts of the app that keep a connection open switch at the next restart; the video worker and GitHub Actions keep using their own copy.
                  </div>
                </div>
              )}

              <div style={{ display: 'flex', gap: '10px', alignItems: 'center', flexWrap: 'wrap', marginTop: '14px' }}>
                <Button variant="teal" href={c.consoleUrl} target="_blank" rel="noopener noreferrer">1. Get a new token ↗</Button>
                {pasteTargets(c).filter(() => mk[c.id] === undefined).map(t => (
                  <Button key={t.url + t.label} variant="teal" href={t.url} target={t.url.startsWith('/') ? undefined : '_blank'} rel="noopener noreferrer" title={t.note}>2. Paste it: {t.label.length > 44 ? t.label.slice(0, 42) + '…' : t.label} ↗</Button>
                ))}
                {historyAvailable && (
                  <Button variant="ghost" onClick={() => markRotated(c.id)} disabled={saving === c.id}>
                    {saving === c.id ? 'Saving…' : '3. Mark rotated'}
                  </Button>
                )}
                <span style={{ fontSize: '12px', color: 'var(--ink4)' }}>
                  After pasting, set the new expiry date above, press Save date, then Mark rotated. {rot ? `Last rotated ${new Date(rot.at).toLocaleDateString()}${rot.by ? ` by ${rot.by}` : ''}` : 'Never recorded'}
                </span>
              </div>
            </Card>
          )
        })}

        {rows.length === 0 && <div style={{ fontSize: '13px', color: 'var(--ink4)' }}>Nothing matches.</div>}

        <Card padded>
          <div style={{ fontSize: '15px', fontWeight: 800, color: 'var(--ink)', marginBottom: '4px' }}>Paid subscriptions</div>
          <div style={{ fontSize: '12.5px', color: 'var(--ink3)', lineHeight: 1.6, marginBottom: '10px' }}>
            What we pay for, how often, and who owns it. A lapsed plan looks like a bug (R2 lapsing broke every document link on 6 Nov 2026). &quot;confirm&quot; means not yet read from the billing page. Edit <code>app/lib/registry/subscriptions.ts</code>.
          </div>
          {BILLING_WARNINGS.map(w => (
            <div key={w} style={{ fontSize: '12.5px', color: 'var(--amber)', lineHeight: 1.6, marginBottom: '10px' }}><strong>Check:</strong> {w}</div>
          ))}
          {SUBSCRIPTIONS.map(s => (
            <div key={s.id} style={{ borderTop: '1px solid var(--border)', padding: '12px 0', fontSize: '12.5px', lineHeight: 1.6 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', gap: '10px', flexWrap: 'wrap', alignItems: 'center' }}>
                <div><strong style={{ fontSize: '14px', color: 'var(--ink)' }}>{s.platform}</strong> <span style={{ color: 'var(--ink3)' }}>· {s.plan}</span></div>
                <Badge color={s.status === 'active' ? 'teal' : 'amber'}>{s.status === 'active' ? 'Active' : 'Needs checking'}</Badge>
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '6px 20px', marginTop: '6px' }}>
                <div><span style={{ color: 'var(--ink4)', fontWeight: 700 }}>Cost</span><br />{s.cost}</div>
                <div><span style={{ color: 'var(--ink4)', fontWeight: 700 }}>Billed</span><br />{s.frequency}</div>
                <div><span style={{ color: 'var(--ink4)', fontWeight: 700 }}>Renews</span><br />{s.renews}</div>
                <div><span style={{ color: 'var(--ink4)', fontWeight: 700 }}>Pays with</span><br />{s.payWith}</div>
                <div style={{ gridColumn: '1 / -1' }}><span style={{ color: 'var(--ink4)', fontWeight: 700 }}>Account</span><br />{s.login}</div>
                {s.note && <div style={{ gridColumn: '1 / -1', color: 'var(--ink3)' }}>{s.note}</div>}
              </div>
              <div style={{ marginTop: '8px' }}><Button variant="teal" href={s.billingUrl} target="_blank" rel="noopener noreferrer">Open billing ↗</Button></div>
            </div>
          ))}
        </Card>

        <Card padded>
          <div style={{ fontSize: '15px', fontWeight: 800, color: 'var(--ink)', marginBottom: '4px' }}>Retired — delete from Railway</div>
          <div style={{ fontSize: '12.5px', color: 'var(--ink3)', lineHeight: 1.6, marginBottom: '10px' }}>
            These variables are no longer read by the app. If they are still in Railway, delete them (after the release that removed their code is live).
          </div>
          {Object.entries(RETIRED_VARS).map(([name, why]) => (
            <div key={name} style={{ display: 'flex', gap: '10px', alignItems: 'baseline', fontSize: '12.5px', padding: '4px 0', flexWrap: 'wrap' }}>
              <code style={{ fontSize: '11.5px', padding: '2px 8px', borderRadius: '6px', background: 'var(--card-hi)', border: '1px solid var(--border)' }}>{name}</code>
              <span style={{ color: 'var(--ink3)' }}>{why}</span>
            </div>
          ))}
        </Card>
      </div>
    </div>
  )
}
