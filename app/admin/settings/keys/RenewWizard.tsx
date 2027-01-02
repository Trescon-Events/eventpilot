'use client'

import { useState } from 'react'
import { Button, Input } from '@/app/components/ui'
import type { Credential } from '@/app/lib/registry/credentials'
import { guideFor, type CopyItem } from '@/app/lib/registry/renewal-guides'
import { MODE } from '@/app/lib/registry/keys-view'

/* Renew wizard: Create the new key > Paste it > Set the expiry > Finish. Steps are forced in order: Next unlocks only when the step is done.
   Everything the person has to type or pick is a copy-able line. Never shows or stores a secret except what is pasted into the one paste box,
   which goes straight to the server and is cleared. */
const STEPS = ['Create', 'Paste', 'Expiry', 'Finish'] as const

function LinkBtn({ href, onClick, variant = 'teal', children }: { href: string; onClick?: () => void; variant?: 'teal' | 'ghost'; children: React.ReactNode }) {
  return <a href={href} target="_blank" rel="noopener noreferrer" onClick={onClick} className={`tbtn tbtn-${variant}`} style={{ display: 'inline-block' }}>{children}</a>
}

/** A plain instruction is read, not copied; only "Label: value" lines and names get a Copy button. */
function Warn({ children }: { children: React.ReactNode }) { return <div style={{ fontSize: 13, color: 'var(--amber)', lineHeight: 1.6, marginTop: 6 }}>{children}</div> }

function Choose({ line }: { line: string }) {
  const item = asItem(line)
  return item.label ? <Copy item={item} /> : <div style={{ fontSize: 13.5, color: 'var(--ink)', lineHeight: 1.6, marginTop: 6 }}>• {line}</div>
}

function Copy({ item }: { item: CopyItem }) {
  const [done, setDone] = useState(false)
  return (
    <div style={{ display: 'flex', gap: 8, alignItems: 'center', padding: '8px 10px', border: '1px solid var(--border)', borderRadius: 8, background: 'var(--card-hi)', marginTop: 6 }}>
      <div style={{ flex: 1, minWidth: 0, fontSize: 13, color: 'var(--ink)', wordBreak: 'break-word' }}>
        {item.label && <span style={{ color: 'var(--ink4)', fontWeight: 700 }}>{item.label}: </span>}<code style={{ fontSize: 13 }}>{item.value}</code>
      </div>
      {!item.show && <Button variant="ghost" onClick={() => { navigator.clipboard?.writeText(item.value); setDone(true); setTimeout(() => setDone(false), 1500) }}>{done ? 'Copied' : 'Copy'}</Button>}
    </div>
  )
}

/** "Label: value" lines are copyable as the value; plain lines copy whole. */
const asItem = (line: string): CopyItem => { const m = /^([^:]{3,60}): (.+)$/.exec(line); return m ? { label: m[1], value: m[2] } : { value: line } }

export default function RenewWizard({ c, startAt = 0, expiresOn, onClose, onDone }: {
  c: Credential; startAt?: number; expiresOn: string | null; onClose: () => void; onDone: (r: { expiresOn: string | null; never: boolean }) => void
}) {
  const g = guideFor(c)
  const [step, setStep] = useState(startAt)
  const [opened, setOpened] = useState(false)       // the Create link was opened
  const [openedPaste, setOpenedPaste] = useState(false)
  const [pasted, setPasted] = useState(false)       // paste step satisfied
  const [value, setValue] = useState('')
  const [date, setDate] = useState(expiresOn ?? '')
  const [never, setNever] = useState(false)
  const [expiryOk, setExpiryOk] = useState<string | null | undefined>(undefined)   // undefined = not set yet
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)

  async function post(url: string, method: string, body: object) {
    const r = await fetch(url, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
    return { ok: r.ok, data: await r.json().catch(() => ({})) as Record<string, unknown> }
  }
  async function savePaste() {
    setBusy(true); setMsg(null)
    try {
      const p = g.paste
      let r: { ok: boolean; data: Record<string, unknown> }
      if (p.kind === 'managed') r = await post('/api/admin/credentials/key', 'PUT', { id: c.id, value })
      else if (p.kind === 'signals-gh') r = await post('/api/signals/settings', 'PUT', { ghAccount: p.account, ghValue: value })
      else if (p.kind === 'signals-cf') r = await post('/api/signals/settings', 'PUT', { cfAccount: p.account, cfValue: value })
      else return
      const v = r.data.verify as { ok?: boolean; detail?: string } | undefined
      const ok = r.ok && (v ? v.ok !== false : true)
      setMsg({ ok, text: (v?.detail as string) || (r.data.message as string) || (r.data.error as string) || (ok ? 'Saved.' : 'Not saved.') })
      if (ok) { setPasted(true); setValue('') }
    } finally { setBusy(false) }
  }
  async function readExpiry() {
    setBusy(true); setMsg(null)
    const r = await post('/api/admin/credentials/expiry', 'POST', { id: c.id })
    setBusy(false)
    if (!r.ok) return setMsg({ ok: false, text: (r.data.error as string) || 'Could not read it.' })
    setExpiryOk((r.data.expiresOn as string | null) ?? null)
  }
  async function saveExpiry() {
    setBusy(true); setMsg(null)
    const r = await post('/api/admin/credentials/expiry', 'PUT', never ? { id: c.id, never: true } : { id: c.id, expiresOn: date })
    setBusy(false)
    if (!r.ok) return setMsg({ ok: false, text: (r.data.error as string) || 'Could not save.' })
    setExpiryOk(never ? null : date)
  }
  async function finish() {
    setBusy(true); setMsg(null)
    const r = await post('/api/admin/credentials', 'POST', { id: c.id, note: 'Renewed with the Renew wizard' })
    setBusy(false)
    if (!r.ok) return setMsg({ ok: false, text: (r.data.error as string) || 'Could not be recorded. Try again.' })
    onDone({ expiresOn: expiryOk ?? null, never: expiryOk === null })
  }

  const pasteInApp = g.paste.kind !== 'link'
  const canNext = step === 0 ? opened : step === 1 ? (pasteInApp ? pasted : openedPaste) : step === 2 ? expiryOk !== undefined : true
  const expiryText = expiryOk === undefined ? '' : expiryOk ? `Expires ${expiryOk}` : 'Never expires'

  return (
    <div role="dialog" aria-modal="true" aria-label={`${startAt === 2 ? 'Set the expiry date of' : 'Renew'} ${c.platform}`} style={{ position: 'fixed', inset: 0, background: 'color-mix(in srgb, black 60%, transparent)', zIndex: 1000, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16 }}>
      <div style={{ width: 'min(640px, 100%)', maxHeight: '90vh', display: 'flex', flexDirection: 'column', background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 14, overflow: 'hidden' }}>
        {/* The title, the steps and the buttons stay in place; only the middle scrolls. A click beside the window does not close it: a half-finished renewal would be lost. */}
        <div style={{ padding: '18px 22px 0', borderBottom: '1px solid var(--border)' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10 }}>
          <div>
            <div style={{ fontSize: 12, color: 'var(--ink4)', fontWeight: 700 }}>{startAt === 2 ? 'Set the expiry date' : 'Renew'}</div>
            <div style={{ fontSize: 17, fontWeight: 800, color: 'var(--ink)' }}>{c.platform}</div>
          </div>
          <Button variant="ghost" onClick={onClose}>Close</Button>
        </div>
        {startAt === 2 ? <div style={{ height: 14 }} /> : <div style={{ display: 'flex', gap: 6, margin: '14px 0' }}>
          {STEPS.map((s, i) => (
            <div key={s} style={{ flex: 1, textAlign: 'center', padding: '6px 0', fontSize: 12, fontWeight: 700, borderRadius: 8, border: '1px solid var(--border)', background: i === step ? 'var(--teal)' : 'transparent', color: i === step ? 'var(--surface)' : i < step ? 'var(--teal)' : 'var(--ink4)' }}>
              {i < step ? '✓ ' : `${i + 1}. `}{s}
            </div>
          ))}
        </div>}
        </div>
        <div style={{ flex: 1, minHeight: 0, overflowY: 'auto', padding: '16px 22px' }}>

        {step === 0 && (
          <div>
            <div style={{ fontSize: 14, fontWeight: 800, color: 'var(--ink)' }}>Step 1. Create the new key</div>
            <div style={{ fontSize: 13, color: 'var(--ink3)', lineHeight: 1.6, marginTop: 4 }}>{c.what}</div>
            {(c.mode === 'old-dies' || c.mode === 'must-match') && <Warn><strong>{MODE[c.mode].label}.</strong> {MODE[c.mode].hint}</Warn>}
            {c.alsoSet && <Warn><strong>Also change it here:</strong> {c.alsoSet}</Warn>}
            {c.note && <Warn><strong>Note:</strong> {c.note}</Warn>}
            <div style={{ fontSize: 13, color: 'var(--ink2)', margin: '6px 0' }}>Go to: {g.create.where}</div>
            <LinkBtn href={c.consoleUrl} onClick={() => setOpened(true)}>Open {c.platform.split(':')[0].split(' (')[0]} ↗</LinkBtn>
            {g.create.copy.map(i => <Copy key={i.value} item={i} />)}
            <div style={{ fontSize: 13, fontWeight: 700, color: 'var(--ink)', marginTop: 12 }}>Then:</div>
            {g.create.choose.map(l => <Choose key={l} line={l} />)}
            {!opened && <div style={{ fontSize: 12, color: 'var(--ink4)', marginTop: 10 }}>Open the page above to unlock Next.</div>}
          </div>
        )}

        {step === 1 && (
          <div>
            <div style={{ fontSize: 14, fontWeight: 800, color: 'var(--ink)' }}>Step 2. Paste the new key</div>
            {pasteInApp ? (
              <>
                <div style={{ fontSize: 13, color: 'var(--ink2)', margin: '6px 0 8px' }}>Paste it here. It is checked first, stored encrypted, and never shown again.</div>
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                  <div style={{ flex: '1 1 300px', minWidth: 0 }}><Input type="password" autoComplete="off" value={value} onChange={e => setValue(e.target.value)} placeholder="Paste the new key" disabled={pasted} /></div>
                  <Button variant="teal" onClick={savePaste} disabled={busy || pasted || !value.trim()}>{busy ? 'Checking…' : pasted ? 'Saved ✓' : 'Save and check'}</Button>
                </div>
              </>
            ) : g.paste.kind === 'link' ? (
              <>
                <div style={{ fontSize: 13, color: 'var(--ink2)', margin: '6px 0' }}>{g.paste.how}</div>
                <LinkBtn href={g.paste.url} onClick={() => setOpenedPaste(true)}>Open: {g.paste.label} ↗</LinkBtn>
                {(g.paste.copy ?? []).map(i => <Copy key={i.value} item={i} />)}
                {!openedPaste && <div style={{ fontSize: 12, color: 'var(--ink4)', marginTop: 10 }}>Open the page above to unlock Next.</div>}
              </>
            ) : null}
          </div>
        )}

        {step === 2 && (
          <div>
            <div style={{ fontSize: 14, fontWeight: 800, color: 'var(--ink)' }}>{startAt === 2 ? 'When does it expire?' : 'Step 3. Set the expiry date'}</div>
            {g.expiry.mode === 'auto' ? (
              <>
                <div style={{ fontSize: 13, color: 'var(--ink2)', margin: '6px 0 8px' }}>EventPilot reads the expiry date from {g.expiry.platform} for you.</div>
                <Button variant="teal" onClick={readExpiry} disabled={busy || expiryOk !== undefined}>{busy ? 'Reading…' : expiryOk !== undefined ? 'Done ✓' : `Read it from ${g.expiry.platform}`}</Button>
              </>
            ) : (
              <>
                <div style={{ fontSize: 13, color: 'var(--ink2)', margin: '6px 0 8px' }}>{g.expiry.hint}</div>
                <LinkBtn href={c.consoleUrl} variant="ghost">Open where it is listed ↗</LinkBtn>
                <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', marginTop: 10 }}>
                  <input type="date" value={date} disabled={never || expiryOk !== undefined} onChange={e => setDate(e.target.value)} style={{ background: 'var(--card-hi)', color: 'var(--ink)', border: '1px solid var(--border)', borderRadius: 6, padding: '6px 10px', fontSize: 13 }} />
                  <label style={{ fontSize: 13, color: 'var(--ink2)' }}><input type="checkbox" checked={never} disabled={expiryOk !== undefined} onChange={e => setNever(e.target.checked)} /> It never expires</label>
                  <Button variant="teal" onClick={saveExpiry} disabled={busy || expiryOk !== undefined || (!never && !date)}>{expiryOk !== undefined ? 'Saved ✓' : 'Save'}</Button>
                </div>
              </>
            )}
            {expiryText && <div style={{ fontSize: 13, color: 'var(--teal)', marginTop: 10, fontWeight: 700 }}>{expiryText}</div>}
          </div>
        )}

        {step === 3 && (
          <div>
            <div style={{ fontSize: 14, fontWeight: 800, color: 'var(--ink)' }}>Step 4. Finish</div>
            <div style={{ fontSize: 13, color: 'var(--ink2)', margin: '6px 0' }}>The new key is in place and the expiry is recorded ({expiryText || 'recorded'}). Before you finish:</div>
            {c.alsoSet && <Warn><strong>First change it here too, or that part stops working:</strong> {c.alsoSet}</Warn>}
            {(g.finish ?? ['Check that the part of EventPilot that uses it works.', 'If this key replaces an older one, delete the old one on the platform now. If it is the first key, there is nothing to delete.']).map(l => <div key={l} style={{ fontSize: 13, color: 'var(--ink)', margin: '4px 0' }}>• {l}</div>)}
          </div>
        )}

        {msg && <div role={msg.ok ? 'status' : 'alert'} style={{ fontSize: 13, marginTop: 12, color: msg.ok ? 'var(--teal)' : 'var(--amber)' }}>{msg.text}</div>}
        </div>

        <div style={{ display: 'flex', justifyContent: 'space-between', padding: '14px 22px', borderTop: '1px solid var(--border)' }}>
          <Button variant="ghost" onClick={() => { setMsg(null); setStep(s => Math.max(startAt === 2 ? 2 : 0, s - 1)) }} disabled={step === (startAt === 2 ? 2 : 0)}>Back</Button>
          {startAt === 2
            ? <Button variant="teal" onClick={() => onDone({ expiresOn: expiryOk ?? null, never: expiryOk === null })} disabled={expiryOk === undefined}>Done</Button>
            : step < 3 ? <Button variant="teal" onClick={() => { setMsg(null); setStep(s => s + 1) }} disabled={!canNext}>Next</Button>
            : <Button variant="teal" onClick={finish} disabled={busy}>{busy ? 'Saving…' : 'Finish'}</Button>}
        </div>
      </div>
    </div>
  )
}
