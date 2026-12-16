'use client'

import { useState, useEffect, useCallback } from 'react'
import { useRouter } from 'next/navigation'
import PageHeader from '@/app/components/PageHeader'
import LocationSelect from '@/app/components/LocationSelect'
import { KNOWN_CITIES, COUNTRIES } from '@/app/lib/docuhub/locations'
import { docuhubDomain } from '@/app/lib/docuhub/domain'

type DocType = {
  id: string; key: string; label: string; slug_prefix: string
  requires_event_attribution: boolean; requires_client_attribution: boolean; supports_expiry: boolean
  default_visibility: string; allowed_formats: string[]
}
type EventOption = { id: string; name: string; event_date: string | null; actual_start_date?: string | null; actual_end_date?: string | null; venue: string | null; city: string | null }
type StaffOption = { id: string; name: string; email: string }

const EVENT_TYPES = [
  { value: 'managed', label: 'Managed' },
  { value: 'signature', label: 'Signature' },
  { value: 'bespoke', label: 'Bespoke' },
]

const EVENT_FORMATS = [
  { value: 'in_person', label: 'In-person' },
  { value: 'virtual', label: 'Virtual' },
  { value: 'hybrid', label: 'Hybrid' },
]

export default function DocuHubUploadPage() {
  const router = useRouter()
  const [docTypes, setDocTypes] = useState<DocType[]>([])
  const [selectedType, setSelectedType] = useState<DocType | null>(null)
  const [format, setFormat] = useState<'file' | 'link'>('file')
  const [title, setTitle] = useState('')
  const [linkName, setLinkName] = useState('')
  const [file, setFile] = useState<File | null>(null)
  const [dragging, setDragging] = useState(false)
  const [copied, setCopied] = useState(false)
  const [externalUrl, setExternalUrl] = useState('')
  const [visibility, setVisibility] = useState('internal')
  const [events, setEvents] = useState<EventOption[]>([])
  const [eventId, setEventId] = useState('')
  const [eventSearch, setEventSearch] = useState('')
  const [eventOpen, setEventOpen] = useState(false)
  const [eventLabel, setEventLabel] = useState('')
  const [eventType, setEventType] = useState('')
  const [eventStartDate, setEventStartDate] = useState('')
  const [eventEndDate, setEventEndDate] = useState('')
  const [eventCity, setEventCity] = useState('')
  const [eventCountry, setEventCountry] = useState('')
  const [eventVenue, setEventVenue] = useState('')
  const [series, setSeries] = useState('')
  const [eventFormat, setEventFormat] = useState('')
  const [eventRegion, setEventRegion] = useState('')
  const [staffOptions, setStaffOptions] = useState<StaffOption[]>([])
  const [clientName, setClientName] = useState('')
  const [ownerStaffId, setOwnerStaffId] = useState('')
  const [expiresAt, setExpiresAt] = useState('')
  const [description, setDescription] = useState('')
  const [uploading, setUploading] = useState(false)
  const [msg, setMsg] = useState('')
  const [resultLink, setResultLink] = useState<{ prefix: string; slug: string; visibility: string } | null>(null)

  // Drop a file anywhere in the window (file uploads only).
  const acceptDrop = format === 'file' && !!selectedType
  const onWindowDrop = useCallback((e: DragEvent) => {
    e.preventDefault(); setDragging(false)
    const f = e.dataTransfer?.files?.[0]
    if (f) setFile(f)
  }, [])
  useEffect(() => {
    if (!acceptDrop) return
    const over = (e: DragEvent) => { if (e.dataTransfer?.types?.includes('Files')) { e.preventDefault(); setDragging(true) } }
    const leave = (e: DragEvent) => { if (!e.relatedTarget) setDragging(false) }
    window.addEventListener('dragover', over); window.addEventListener('dragleave', leave); window.addEventListener('drop', onWindowDrop)
    return () => { window.removeEventListener('dragover', over); window.removeEventListener('dragleave', leave); window.removeEventListener('drop', onWindowDrop) }
  }, [acceptDrop, onWindowDrop])

  useEffect(() => {
    fetch('/api/docuhub/doc-types').then(r => r.json()).then(d => setDocTypes(Array.isArray(d) ? d : []))
    fetch('/api/events').then(r => r.json()).then(d => setEvents(Array.isArray(d) ? d : [])).catch(() => {})
    fetch('/api/staff-list').then(r => r.json()).then(d => setStaffOptions(Array.isArray(d) ? d : [])).catch(() => {})
  }, [])

  function pickType(t: DocType) {
    setSelectedType(t)
    setFormat(t.allowed_formats.includes('file') ? 'file' : 'link')
    setVisibility(t.default_visibility)
    setMsg('')
  }

  function pickEvent(id: string) {
    setEventId(id)
    const ev = events.find(e => e.id === id)
    if (!id) { setEventStartDate(''); setEventEndDate('') }
    if (ev) {
      setEventLabel(ev.name)
      // A linked event's dates are its real event days, never typed and never the project dates.
      setEventStartDate(ev.actual_start_date ?? '')
      setEventEndDate(ev.actual_end_date ?? ev.actual_start_date ?? '')
      setEventVenue(ev.venue ?? '')
      setEventCity(ev.city ?? '')
    }
  }

  async function submit() {
    if (!selectedType) return
    if (!title.trim()) { setMsg('Title is required.'); return }
    const needsLinkName = selectedType.key === 'corporate_deck'
    if (needsLinkName && !linkName.trim()) { setMsg('Link name is required for this document type (for example middle-east).'); return }
    if (format === 'file' && !file) { setMsg('Please choose a file.'); return }
    if (format === 'link' && !externalUrl.trim()) { setMsg('Please paste a link.'); return }
    if (selectedType.requires_event_attribution && !eventLabel.trim()) { setMsg('Event name is required for this document type.'); return }
    if (eventId && !eventStartDate) { setMsg('This event has no event days yet. Add them in the Staff Portal and refresh the event, or choose "Not in EventPilot" and type the event.'); return }
    if (selectedType.requires_client_attribution && !clientName.trim()) { setMsg('Client is required for this document type.'); return }

    setUploading(true); setMsg('')
    try {
      let objectKey: string | undefined
      if (format === 'file' && file) {
        const form = new FormData()
        form.append('file', file)
        const upRes = await fetch('/api/docuhub/upload', { method: 'POST', body: form })
        const upData = await upRes.json()
        if (!upRes.ok) { setMsg(upData.error ?? 'Upload failed.'); setUploading(false); return }
        objectKey = upData.object_key
      }

      const res = await fetch('/api/docuhub/documents', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          doc_type_id: selectedType.id, title, format,
          ...(needsLinkName ? { slug: linkName.trim(), slug_exact: true } : {}),
          object_key: objectKey, external_url: format === 'link' ? externalUrl : undefined,
          visibility,
          event_id: eventId || undefined, event_label: eventLabel || undefined,
          event_type: eventType || undefined,
          event_start_date: eventStartDate || undefined, event_end_date: eventEndDate || undefined,
          event_city: eventCity || undefined, event_country: eventCountry || undefined,
          event_venue: eventVenue || undefined, series: series || undefined,
          event_format: eventFormat || undefined, event_region: eventRegion || undefined,
          client_name: clientName || undefined, owner_staff_id: ownerStaffId || undefined,
          link_expires_at: expiresAt ? new Date(expiresAt).toISOString() : undefined,
          description: description || undefined,
        }),
      })
      const data = await res.json()
      if (!res.ok) { setMsg(data.error ?? 'Could not save this document.'); setUploading(false); return }
      setResultLink({ prefix: data.document.doc_types.slug_prefix, slug: data.document.slug, visibility: data.document.visibility })
    } catch {
      setMsg('Could not reach the server.')
    }
    setUploading(false)
  }

  if (resultLink) {
    const link = `https://${docuhubDomain(resultLink.visibility)}/${resultLink.prefix}/${resultLink.slug}`
    return (
      <div style={{ minHeight: '100vh', background: 'var(--surface)', fontFamily: 'var(--font-manrope), sans-serif' }}>
        <PageHeader eyebrow="DocuHub" title="Upload" />
        <div style={{ maxWidth: '560px', margin: '80px auto', padding: '32px', background: 'var(--card)', borderRadius: '16px', border: '1px solid var(--border)', textAlign: 'center' }}>
          <div style={{ fontSize: '18px', fontWeight: 800, color: 'var(--ink)', marginBottom: '10px' }}>Document published</div>
          <div style={{ fontSize: '13px', color: 'var(--ink3)', marginBottom: '16px' }}>This is its permanent link — it stays the same even if you replace the file later.</div>
          <div style={{ padding: '12px', background: 'var(--surface)', borderRadius: '10px', fontFamily: 'monospace', fontSize: '13px', color: 'var(--amber)', marginBottom: '20px', wordBreak: 'break-all' }}>{link}</div>
          <div style={{ display: 'flex', gap: '10px', justifyContent: 'center' }}>
            <button onClick={() => { navigator.clipboard.writeText(link); setCopied(true); setTimeout(() => setCopied(false), 2500) }} style={{ padding: '10px 18px', borderRadius: '9px', border: 'none', background: 'var(--lime)', color: 'var(--lime-dark)', fontSize: '13px', fontWeight: 800, cursor: 'pointer', fontFamily: 'inherit' }}>{copied ? 'Link copied ✓' : 'Copy Link'}</button>
            <button onClick={() => router.push('/admin/toolkit/docuhub')} style={{ padding: '10px 18px', borderRadius: '9px', border: '1px solid var(--border)', background: 'var(--card)', color: 'var(--ink3)', fontSize: '13px', fontWeight: 700, cursor: 'pointer', fontFamily: 'inherit' }}>Back to DocuHub</button>
          </div>
        </div>
      </div>
    )
  }

  return (
    <div style={{ minHeight: '100vh', background: 'var(--surface)', fontFamily: 'var(--font-manrope), sans-serif' }}>
      {dragging && <div style={{ position: 'fixed', inset: 0, zIndex: 1000, background: 'var(--overlay-scrim)', border: '3px dashed var(--amber)', display: 'flex', alignItems: 'center', justifyContent: 'center', pointerEvents: 'none', color: 'var(--ink)', fontSize: '20px', fontWeight: 800 }}>Drop the file to attach it</div>}
      <PageHeader eyebrow="DocuHub" title="Upload a Document" />
      <div style={{ maxWidth: '640px', margin: '0 auto', padding: '24px' }}>
        {!selectedType ? (
          <div>
            <div style={{ fontSize: '13px', fontWeight: 700, color: 'var(--ink3)', marginBottom: '12px' }}>What are you uploading?</div>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
              {docTypes.map(t => (
                <button key={t.id} onClick={() => pickType(t)}
                  style={{ padding: '18px', borderRadius: '12px', border: '1px solid var(--border)', background: 'var(--card)', cursor: 'pointer', textAlign: 'left', fontFamily: 'inherit' }}>
                  <div style={{ fontSize: '14px', fontWeight: 800, color: 'var(--ink)', marginBottom: '4px' }}>{t.label}</div>
                  <div style={{ fontSize: '13px', color: 'var(--ink3)' }}>{t.default_visibility === 'public' ? 'Usually public' : 'Internal only'}{t.supports_expiry ? ' · can expire' : ''}</div>
                </button>
              ))}
            </div>
          </div>
        ) : (
          <div style={{ background: 'var(--card)', border: '1px solid var(--border)', borderRadius: '16px', padding: '24px' }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '16px' }}>
              <div style={{ fontSize: '13px', fontWeight: 800, color: 'var(--amber)', textTransform: 'uppercase', letterSpacing: '0.8px' }}>{selectedType.label}</div>
              <button onClick={() => setSelectedType(null)} style={{ fontSize: '13px', color: 'var(--ink3)', background: 'none', border: 'none', cursor: 'pointer', fontFamily: 'inherit' }}>Change type</button>
            </div>

            <div style={{ marginBottom: '12px' }}>
              <label style={{ fontSize: '13px', fontWeight: 700, color: 'var(--ink3)', display: 'block', marginBottom: '5px' }}>Title</label>
              <input value={title} onChange={e => setTitle(e.target.value)} placeholder="e.g. Dubai FinTech Summit 2026 — Post-Event Report"
                style={{ width: '100%', padding: '9px 12px', borderRadius: '9px', border: '1px solid var(--border)', fontSize: '13px', fontFamily: 'inherit', boxSizing: 'border-box' }} />
            </div>

            {selectedType.key === 'corporate_deck' && (
              <div style={{ marginBottom: '12px' }}>
                <label style={{ fontSize: '13px', fontWeight: 700, color: 'var(--ink3)', display: 'block', marginBottom: '5px' }}>Link name (the variant)</label>
                <input value={linkName} onChange={e => setLinkName(e.target.value.toLowerCase().replace(/\s+/g, '-'))} placeholder="e.g. middle-east, global-long, global-short"
                  style={{ width: '100%', padding: '9px 12px', borderRadius: '9px', border: '1px solid var(--border)', fontSize: '13px', fontFamily: 'inherit', boxSizing: 'border-box' }} />
                <div style={{ fontSize: '12px', color: 'var(--ink4)', marginTop: '4px' }}>
                  The permanent link ends with this: https://{docuhubDomain(visibility)}/{selectedType.slug_prefix}/{linkName || 'link-name'}. Lowercase letters, numbers and hyphens. A name already in use is refused.
                </div>
              </div>
            )}

            {selectedType.allowed_formats.length > 1 && (
              <div style={{ marginBottom: '12px', display: 'flex', gap: '14px' }}>
                {selectedType.allowed_formats.map(f => (
                  <label key={f} style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '13px', color: 'var(--ink)', cursor: 'pointer' }}>
                    <input type="radio" checked={format === f} onChange={() => setFormat(f as 'file' | 'link')} />
                    {f === 'file' ? 'File' : 'Link'}
                  </label>
                ))}
              </div>
            )}

            {format === 'file' ? (
              <div style={{ marginBottom: '12px' }}>
                <label style={{ display: 'block', padding: '18px', border: `1.5px dashed ${file || dragging ? 'var(--amber-border)' : 'var(--border)'}`, borderRadius: '10px', textAlign: 'center', cursor: 'pointer' }}>
                  <input type="file" style={{ display: 'none' }} onChange={e => setFile(e.target.files?.[0] ?? null)} />
                  {file ? <span style={{ fontSize: '13px', fontWeight: 700, color: 'var(--amber)' }}>{file.name}</span> : <span style={{ fontSize: '13px', color: 'var(--ink3)' }}>Drag a file anywhere on this page, or click to select</span>}
                </label>
              </div>
            ) : (
              <div style={{ marginBottom: '12px' }}>
                <label style={{ fontSize: '13px', fontWeight: 700, color: 'var(--ink3)', display: 'block', marginBottom: '5px' }}>Link</label>
                <input value={externalUrl} onChange={e => setExternalUrl(e.target.value)} placeholder="https://..."
                  style={{ width: '100%', padding: '9px 12px', borderRadius: '9px', border: '1px solid var(--border)', fontSize: '13px', fontFamily: 'inherit', boxSizing: 'border-box' }} />
              </div>
            )}

            {selectedType.requires_event_attribution && (
              <div style={{ marginBottom: '12px', padding: '12px', background: 'var(--surface)', borderRadius: '10px' }}>
                <label style={{ fontSize: '13px', fontWeight: 700, color: 'var(--ink3)', display: 'block', marginBottom: '5px' }}>Event (if it already exists in EventPilot)</label>
                <div style={{ position: 'relative', marginBottom: '10px' }}>
                  <input
                    value={eventOpen ? eventSearch : (events.find(e => e.id === eventId)?.name ?? '')}
                    placeholder="Search for an event, or leave empty for an archive record"
                    onFocus={() => { setEventSearch(''); setEventOpen(true) }}
                    onChange={e => { setEventSearch(e.target.value); setEventOpen(true) }}
                    onBlur={() => setTimeout(() => setEventOpen(false), 150)}
                    style={{ width: '100%', padding: '9px 10px', borderRadius: '9px', border: '1px solid var(--border)', fontSize: '13px', fontFamily: 'inherit', boxSizing: 'border-box' }} />
                  {eventOpen && (
                    <div style={{ position: 'absolute', zIndex: 50, left: 0, right: 0, top: '100%', marginTop: '4px', maxHeight: '260px', overflowY: 'auto', background: 'var(--card)', border: '1px solid var(--border)', borderRadius: '9px' }}>
                      <div onMouseDown={() => { pickEvent(''); setEventOpen(false) }} style={{ padding: '9px 12px', fontSize: '13px', color: 'var(--ink3)', cursor: 'pointer' }}>Not in EventPilot / historical — type it below (archive record)</div>
                      {events.filter(ev => ev.name.toLowerCase().includes(eventSearch.trim().toLowerCase())).map(ev => (
                        <div key={ev.id} onMouseDown={() => { pickEvent(ev.id); setEventOpen(false) }} style={{ padding: '9px 12px', fontSize: '13px', color: 'var(--ink)', cursor: 'pointer', background: ev.id === eventId ? 'var(--amber-light)' : 'transparent' }}>{ev.name}</div>
                      ))}
                      {events.filter(ev => ev.name.toLowerCase().includes(eventSearch.trim().toLowerCase())).length === 0 && <div style={{ padding: '9px 12px', fontSize: '13px', color: 'var(--ink4)' }}>No events match</div>}
                    </div>
                  )}
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px', marginBottom: '8px' }}>
                  <input value={eventLabel} onChange={e => setEventLabel(e.target.value)} placeholder="Event name"
                    style={{ padding: '8px 10px', borderRadius: '8px', border: '1px solid var(--border)', fontSize: '13px', fontFamily: 'inherit' }} />
                  <select value={eventType} onChange={e => setEventType(e.target.value)}
                    style={{ padding: '8px 10px', borderRadius: '8px', border: '1px solid var(--border)', fontSize: '13px', fontFamily: 'inherit' }}>
                    <option value="">Event type…</option>
                    {EVENT_TYPES.map(t => <option key={t.value} value={t.value}>{t.label}</option>)}
                  </select>
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px', marginBottom: '8px' }}>
                  <div>
                    <label style={{ fontSize: '12px', color: 'var(--ink3)', display: 'block', marginBottom: '3px' }}>Start date</label>
                    <input type="date" value={eventStartDate} disabled={!!eventId} onChange={e => setEventStartDate(e.target.value)}
                      style={{ width: '100%', padding: '8px 10px', borderRadius: '8px', border: '1px solid var(--border)', fontSize: '13px', fontFamily: 'inherit', boxSizing: 'border-box' }} />
                  </div>
                  <div>
                    <label style={{ fontSize: '12px', color: 'var(--ink3)', display: 'block', marginBottom: '3px' }}>End date</label>
                    <input type="date" value={eventEndDate} disabled={!!eventId} onChange={e => setEventEndDate(e.target.value)}
                      style={{ width: '100%', padding: '8px 10px', borderRadius: '8px', border: '1px solid var(--border)', fontSize: '13px', fontFamily: 'inherit', boxSizing: 'border-box' }} />
                  </div>
                </div>
                {eventId && (
                  <div style={{ fontSize: '12px', color: eventStartDate ? 'var(--ink3)' : 'var(--amber)', marginBottom: '8px', lineHeight: 1.5 }}>
                    {eventStartDate ? 'These dates come from the event itself and cannot be edited here.' : 'This event has no event days yet. Add them in the Staff Portal and refresh the event, then link the document.'}
                  </div>
                )}
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px', marginBottom: '8px' }}>
                  <LocationSelect value={eventCity} onChange={setEventCity} options={KNOWN_CITIES.map(c => c.city)} placeholder="City" />
                  <LocationSelect value={eventCountry} onChange={setEventCountry} options={COUNTRIES} placeholder="Country" />
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px', marginBottom: '8px' }}>
                  <input value={eventVenue} onChange={e => setEventVenue(e.target.value)} placeholder="Venue (optional)"
                    style={{ padding: '8px 10px', borderRadius: '8px', border: '1px solid var(--border)', fontSize: '13px', fontFamily: 'inherit' }} />
                  <input value={series} onChange={e => setSeries(e.target.value)} placeholder="Series (only if multi-edition)"
                    style={{ padding: '8px 10px', borderRadius: '8px', border: '1px solid var(--border)', fontSize: '13px', fontFamily: 'inherit' }} />
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px' }}>
                  <select value={eventFormat} onChange={e => setEventFormat(e.target.value)}
                    style={{ padding: '8px 10px', borderRadius: '8px', border: '1px solid var(--border)', fontSize: '13px', fontFamily: 'inherit' }}>
                    <option value="">Format…</option>
                    {EVENT_FORMATS.map(f => <option key={f.value} value={f.value}>{f.label}</option>)}
                  </select>
                  <input value={eventRegion} onChange={e => setEventRegion(e.target.value)} placeholder="Region (e.g. ASEAN, if no single city)"
                    style={{ padding: '8px 10px', borderRadius: '8px', border: '1px solid var(--border)', fontSize: '13px', fontFamily: 'inherit' }} />
                </div>
              </div>
            )}

            {selectedType.requires_client_attribution && (
              <div style={{ marginBottom: '12px', padding: '12px', background: 'var(--surface)', borderRadius: '10px' }}>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px', marginBottom: '8px' }}>
                  <input value={clientName} onChange={e => setClientName(e.target.value)} placeholder="Client (organisation name)"
                    style={{ padding: '8px 10px', borderRadius: '8px', border: '1px solid var(--border)', fontSize: '13px', fontFamily: 'inherit' }} />
                  <select value={ownerStaffId} onChange={e => setOwnerStaffId(e.target.value)}
                    style={{ padding: '8px 10px', borderRadius: '8px', border: '1px solid var(--border)', fontSize: '13px', fontFamily: 'inherit' }}>
                    <option value="">Owner…</option>
                    {staffOptions.map(s => <option key={s.id} value={s.id}>{s.name} — {s.email}</option>)}
                  </select>
                </div>
                <select value={eventType} onChange={e => setEventType(e.target.value)}
                  style={{ width: '100%', padding: '8px 10px', borderRadius: '8px', border: '1px solid var(--border)', fontSize: '13px', fontFamily: 'inherit' }}>
                  <option value="">Event type…</option>
                  {EVENT_TYPES.map(t => <option key={t.value} value={t.value}>{t.label}</option>)}
                </select>
              </div>
            )}

            <div style={{ display: 'grid', gridTemplateColumns: selectedType.supports_expiry ? '1fr 1fr' : '1fr', gap: '10px', marginBottom: '12px' }}>
              <div>
                <label style={{ fontSize: '13px', fontWeight: 700, color: 'var(--ink3)', display: 'block', marginBottom: '5px' }}>Visibility</label>
                <select value={visibility} onChange={e => setVisibility(e.target.value)}
                  style={{ width: '100%', padding: '9px 10px', borderRadius: '9px', border: '1px solid var(--border)', fontSize: '13px', fontFamily: 'inherit' }}>
                  <option value="public">Public</option>
                  <option value="internal">Internal (Trescon staff only)</option>
                </select>
              </div>
              {selectedType.supports_expiry && (
                <div>
                  <label style={{ fontSize: '13px', fontWeight: 700, color: 'var(--ink3)', display: 'block', marginBottom: '5px' }}>Link expires (optional)</label>
                  <input type="date" value={expiresAt} onChange={e => setExpiresAt(e.target.value)}
                    style={{ width: '100%', padding: '9px 10px', borderRadius: '9px', border: '1px solid var(--border)', fontSize: '13px', fontFamily: 'inherit', boxSizing: 'border-box' }} />
                </div>
              )}
            </div>

            <div style={{ marginBottom: '16px' }}>
              <label style={{ fontSize: '13px', fontWeight: 700, color: 'var(--ink3)', display: 'block', marginBottom: '5px' }}>Description (optional)</label>
              <textarea value={description} onChange={e => setDescription(e.target.value)} rows={2}
                style={{ width: '100%', padding: '9px 12px', borderRadius: '9px', border: '1px solid var(--border)', fontSize: '13px', fontFamily: 'inherit', boxSizing: 'border-box', resize: 'vertical' }} />
            </div>

            {msg && <div style={{ fontSize: '13px', padding: '9px 12px', borderRadius: '8px', background: 'var(--red-light)', border: '1px solid var(--red-border)', color: 'var(--red)', marginBottom: '12px' }}>{msg}</div>}

            <button onClick={submit} disabled={uploading}
              style={{ width: '100%', padding: '12px', borderRadius: '10px', border: 'none', background: uploading ? 'var(--border)' : 'var(--amber)', color: uploading ? 'var(--ink4)' : 'var(--amber-light)', fontSize: '13px', fontWeight: 800, cursor: uploading ? 'not-allowed' : 'pointer', fontFamily: 'inherit' }}>
              {uploading ? 'Publishing…' : 'Publish to DocuHub'}
            </button>
          </div>
        )}
      </div>
    </div>
  )
}
