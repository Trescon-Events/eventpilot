'use client'

import { use, useCallback, useEffect, useRef, useState } from 'react'
import { ACCEPT, BOOTH_LABEL, fileProblem, TERMS, type BoothStatus, type BoothType, type Slot } from '@/app/lib/booths/spec'

/* Booth artwork upload (2026-12-30) — the page an exhibitor opens from their private link. No login. It shows only the panels of THEIR booth, with the
   print size of each. Files go straight to private storage in parts (each part is retried), and everything already uploaded is still there on the next visit. */

type Contact = { first_name: string; last_name: string; email: string; mobile: string }
type Data = {
  event_name: string; company_name: string; booth_type: BoothType; booth_number: string | null; is_corner: boolean; status: BoothStatus; editable: boolean; team_note: string | null
  contact: Contact; deadline: string | null; guide_url: string | null; floor_plan_url: string | null; slots: Slot[]; files: Array<{ slot: string; name: string; size: number }>
}
type Upload = { name: string; pct: number; error?: string }

const STYLES = `
  .ba-shell { min-height: 100vh; background: var(--surface); font-family: var(--font-manrope), Manrope, sans-serif; color: var(--ink); }
  .ba-wrap { max-width: 820px; margin: 0 auto; padding: clamp(16px, 4vw, 40px) 16px 80px; }
  .ba-event { font-size: 13px; font-weight: 800; color: var(--teal); }
  .ba-h1 { font-size: clamp(23px, 5vw, 31px); font-weight: 900; margin: 6px 0 8px; line-height: 1.2; }
  .ba-p { font-size: 15px; line-height: 1.6; color: var(--ink2); margin: 0 0 12px; }
  .ba-card { background: var(--card); border: 1px solid var(--border); border-radius: 14px; padding: 18px; margin-bottom: 16px; }
  .ba-h2 { font-size: 17px; font-weight: 900; margin: 0 0 12px; }
  .ba-list { list-style: disc; margin: 0; padding-left: 20px; font-size: 14.5px; line-height: 1.65; color: var(--ink2); }
  .ba-link { color: var(--teal); font-weight: 700; }
  .ba-slot { display: flex; gap: 14px; align-items: center; justify-content: space-between; padding: 14px 0; border-top: 1px solid var(--border-light); flex-wrap: wrap; }
  .ba-slot:first-of-type { border-top: none; }
  .ba-slot-main { flex: 1 1 300px; min-width: 0; }
  .ba-slot-name { font-size: 15px; font-weight: 800; }
  .ba-small { font-size: 13px; color: var(--ink3); line-height: 1.5; margin-top: 2px; overflow-wrap: anywhere; }
  .ba-ok { color: var(--success); font-weight: 700; }
  .ba-bad { color: var(--red); font-weight: 600; }
  .ba-bar { height: 6px; border-radius: 6px; background: var(--border); overflow: hidden; margin-top: 8px; }
  .ba-bar > i { display: block; height: 100%; background: var(--teal); transition: width .2s; }
  .ba-file { position: relative; display: inline-flex; padding: 10px 16px; border-radius: 10px; border: 1.5px solid var(--teal-border); color: var(--teal); font-size: 14px; font-weight: 800; cursor: pointer; }
  .ba-file input { position: absolute; inset: 0; opacity: 0; cursor: pointer; width: 100%; font-size: 0; }
  .ba-file:focus-within { outline: 2px solid var(--teal); outline-offset: 2px; }
  .ba-file.off { opacity: .5; pointer-events: none; }
  .ba-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; }
  @media (max-width: 560px) { .ba-grid { grid-template-columns: 1fr; } }
  .ba-label { display: block; font-size: 13px; font-weight: 700; color: var(--ink2); }
  .ba-input { width: 100%; box-sizing: border-box; margin-top: 5px; padding: 11px 12px; border-radius: 10px; border: 1px solid var(--border); background: var(--surface); color: var(--ink); font-size: 16px; font-family: inherit; }
  .ba-terms { display: flex; gap: 10px; align-items: flex-start; font-size: 14px; line-height: 1.6; color: var(--ink2); }
  .ba-terms input { width: 20px; height: 20px; flex: none; margin-top: 2px; }
  .ba-btn { padding: 15px 22px; border-radius: 12px; border: none; background: var(--teal); color: white; font-weight: 800; font-size: 16px; cursor: pointer; font-family: inherit; width: 100%; margin-top: 16px; }
  .ba-btn[disabled] { opacity: .5; cursor: default; }
  .ba-note { padding: 14px 16px; border-radius: 12px; margin-bottom: 16px; font-size: 15px; line-height: 1.6; white-space: pre-wrap; overflow-wrap: anywhere; }
  .ba-note.amber { background: var(--amber-light); border: 1px solid var(--amber-border); }
  .ba-note.good { background: var(--teal-light); border: 1px solid var(--teal-border); }
`

const fmtDay = (d: string) => new Date(d + 'T12:00:00Z').toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })
const fmtSize = (n: number) => (n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`)
const wait = (ms: number) => new Promise(r => setTimeout(r, ms))

function sendPart(url: string, blob: Blob, onProgress: (sent: number) => void): Promise<void> {
  return new Promise((resolve, reject) => {
    const x = new XMLHttpRequest()
    x.open('PUT', url)
    x.upload.onprogress = e => onProgress(e.loaded)
    x.onload = () => (x.status >= 200 && x.status < 300 ? resolve() : reject(new Error(`Upload failed (${x.status}).`)))
    x.onerror = () => reject(new Error('The connection dropped.'))
    x.send(blob)
  })
}

export default function BoothArtworkPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = use(params)
  const api = `/api/public/booth-artwork/${encodeURIComponent(token)}`
  const [data, setData] = useState<Data | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [contact, setContact] = useState<Contact>({ first_name: '', last_name: '', email: '', mobile: '' })
  const [uploads, setUploads] = useState<Record<string, Upload>>({})
  const [terms, setTerms] = useState(false)
  const [saving, setSaving] = useState(false)
  const [formError, setFormError] = useState<string | null>(null)
  const firstLoad = useRef(true)

  const load = useCallback(async () => {
    const res = await fetch(api).catch(() => null)
    const body = await res?.json().catch(() => null)
    if (!res?.ok || !body) { if (firstLoad.current) setError(body?.error ?? 'This page could not be loaded. Please check your connection and try again.'); return }
    setData(body)
    if (firstLoad.current) { firstLoad.current = false; setContact(body.contact) } // never overwrite what the person is typing
  }, [api])
  useEffect(() => { void (async () => { await load() })() }, [load])

  const busy = Object.values(uploads).some(u => !u.error)
  useEffect(() => {
    if (!busy) return
    const warn = (e: BeforeUnloadEvent) => e.preventDefault()
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [busy])

  async function call<T>(body: Record<string, unknown>): Promise<T> {
    const res = await fetch(api, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).catch(() => null)
    const out = await res?.json().catch(() => null)
    if (!res?.ok) throw new Error(out?.error ?? 'The connection dropped. Please try again.')
    return out as T
  }

  async function upload(slot: Slot, file: File) {
    const set = (u: Upload | null) => setUploads(all => { const next = { ...all }; if (u) next[slot.key] = u; else delete next[slot.key]; return next })
    setFormError(null)
    const problem = fileProblem(slot, file.name, file.size)
    if (problem) { set({ name: file.name, pct: 0, error: problem }); return }
    set({ name: file.name, pct: 0 })
    try {
      const { file_id, part_size, parts } = await call<{ file_id: string; part_size: number; parts: number }>({ action: 'start', slot: slot.key, name: file.name, size: file.size })
      for (let n = 1; n <= parts; n++) {
        const from = (n - 1) * part_size, blob = file.slice(from, from + part_size)
        for (let attempt = 1; ; attempt++) {
          try {
            const { url } = await call<{ url: string }>({ action: 'part', file_id, part: n })
            await sendPart(url, blob, sent => set({ name: file.name, pct: Math.min(99, Math.round(((from + sent) / file.size) * 100)) }))
            break
          } catch (e) { if (attempt >= 4) throw e; await wait(attempt * 2000) }
        }
      }
      await call({ action: 'finish', file_id })
      await load(); set(null)
    } catch (e) { set({ name: file.name, pct: 0, error: e instanceof Error ? e.message : 'The upload failed. Please try again.' }) }
  }

  async function submit() {
    setSaving(true); setFormError(null)
    try { await call({ action: 'submit', ...contact, terms }); await load(); window.scrollTo({ top: 0, behavior: 'smooth' }) }
    catch (e) { setFormError(e instanceof Error ? e.message : 'Could not submit. Please try again.') }
    setSaving(false)
  }

  if (error || !data) return (
    <div className="ba-shell"><style>{STYLES}</style><div className="ba-wrap"><p className="ba-p" role={error ? 'alert' : undefined}>{error ?? 'Loading…'}</p></div></div>
  )

  const have = new Map(data.files.map(f => [f.slot, f]))
  const missing = data.slots.filter(s => s.required && !have.has(s.key))
  const groups = [...new Set(data.slots.map(s => s.group))]
  const field = (key: keyof Contact, label: string, type: string, autoComplete: string) => (
    <label className="ba-label">{label}
      <input className="ba-input" type={type} autoComplete={autoComplete} value={contact[key]} onChange={e => setContact(c => ({ ...c, [key]: e.target.value }))} />
    </label>
  )

  return (
    <div className="ba-shell"><style>{STYLES}</style>
      <main className="ba-wrap">
        <div className="ba-event">{data.event_name}</div>
        <h1 className="ba-h1">Booth artwork for {data.company_name}</h1>
        <p className="ba-p">{BOOTH_LABEL[data.booth_type]}{data.booth_number ? `, booth ${data.booth_number}` : ''}{data.is_corner ? ', corner booth' : ''}{data.deadline && data.editable ? `. Please send everything by ${fmtDay(data.deadline)}.` : ''}</p>

        {data.status === 'changes' && <div className="ba-note amber"><strong>Please make these changes and submit again:</strong>{'\n'}{data.team_note}</div>}
        {data.status === 'submitted' && <div className="ba-note good" role="status"><strong>Thank you, we have your artwork.</strong>{'\n'}Our team will check it and contact you if anything needs to change. To replace a file, please contact your Trescon contact.</div>}
        {data.status === 'approved' && <div className="ba-note good" role="status"><strong>Your artwork is approved.</strong>{'\n'}There is nothing more to do here.</div>}

        {data.editable && <section className="ba-card">
          <h2 className="ba-h2">Before you upload</h2>
          <ul className="ba-list">
            <li>Send Adobe Illustrator files or high-resolution PDFs, at the exact size shown for each panel.</li>
            <li>Use CMYK colour mode.</li>
            <li>Use vector logos, images and elements. If you do not have vectors, embed high-quality JPG or PNG images.</li>
            <li>Convert all text to curves or outlines.</li>
          </ul>
          {(data.guide_url || data.floor_plan_url) && <p className="ba-p" style={{ margin: '12px 0 0' }}>
            {data.guide_url && <a className="ba-link" href={data.guide_url} target="_blank" rel="noopener noreferrer">Booth guidelines</a>}
            {data.guide_url && data.floor_plan_url && ' and '}
            {data.floor_plan_url && <a className="ba-link" href={data.floor_plan_url} target="_blank" rel="noopener noreferrer">{data.guide_url ? 'floor plan' : 'Floor plan'}</a>}
          </p>}
        </section>}

        {groups.map(g => <section className="ba-card" key={g}>
          <h2 className="ba-h2">{g}</h2>
          {data.slots.filter(s => s.group === g).map(s => {
            const f = have.get(s.key), u = uploads[s.key], sending = !!u && !u.error
            return <div className="ba-slot" key={s.key}>
              <div className="ba-slot-main">
                <div className="ba-slot-name">{s.label}</div>
                <div className="ba-small">{[s.size, ACCEPT[s.kind].filter(e => e !== 'jpeg').map(e => e.toUpperCase()).join(', '), 'up to 1 GB'].filter(Boolean).join(' · ')}</div>
                {s.help && <div className="ba-small">{s.help}</div>}
                <div aria-live="polite">
                  {f && !sending && <div className="ba-small"><span className="ba-ok">Received</span> {f.name} ({fmtSize(f.size)})</div>}
                  {u?.error && <div className="ba-small ba-bad">{u.error}</div>}
                </div>
                {sending && <><div className="ba-small">Uploading {u.name}: {u.pct}%</div><div className="ba-bar"><i style={{ width: `${u.pct}%` }} /></div></>}
              </div>
              {data.editable && <label className={`ba-file${sending || saving ? ' off' : ''}`}>{f ? 'Replace' : 'Choose file'}
                <input type="file" aria-label={`${f ? 'Replace' : 'Choose file for'} ${s.label}`} disabled={sending || saving} accept={ACCEPT[s.kind].map(e => `.${e}`).join(',')}
                  onChange={e => { const file = e.target.files?.[0]; e.target.value = ''; if (file) void upload(s, file) }} />
              </label>}
            </div>
          })}
        </section>)}

        {data.editable && <section className="ba-card">
          <h2 className="ba-h2">Your contact for this booth</h2>
          <div className="ba-grid">
            {field('first_name', 'First name', 'text', 'given-name')}{field('last_name', 'Last name', 'text', 'family-name')}
            {field('email', 'Email', 'email', 'email')}{field('mobile', 'Mobile, with country code', 'tel', 'tel')}
          </div>
          <label className="ba-terms" style={{ marginTop: 18 }}><input type="checkbox" checked={terms} onChange={e => setTerms(e.target.checked)} /><span>{TERMS}</span></label>
          {missing.length > 0 && <p className="ba-small" style={{ marginTop: 14 }}>Still to upload: {missing.map(s => s.label).join(', ')}. You can close this page and come back to the same link; uploaded files are kept.</p>}
          {formError && <p className="ba-small ba-bad" role="alert" style={{ marginTop: 12 }}>{formError}</p>}
          <button className="ba-btn" disabled={saving || busy || missing.length > 0 || !terms} onClick={() => void submit()}>{saving ? 'Submitting…' : busy ? 'Waiting for uploads…' : 'Submit artwork'}</button>
        </section>}
      </main>
    </div>
  )
}
