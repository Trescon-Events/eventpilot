'use client'
import { useEffect, useRef, useState } from 'react'
import { Button, Badge } from '@/app/components/ui'

/* The standard text field for ANY website text in Website Admin (page titles/descriptions now; banners, roster text later).
   It always brings: a live check against the event's reference docs and rules (warnings only: never blocks), and a "Suggest" button that writes options from those same docs.
   New website modules must use this component for text, so they get the guidelines for free. */

type Finding = { rule_key: string; severity: 'error' | 'warning'; message: string; match: string; suggested_fix?: string }
type Analysis = { page_type: string; purpose: string; primary_topic: string; search_intent: string }
type Option = { text: string; findings: Finding[]; unapprovedNumbers: string[] }
type Props = { eventId: string; kind: 'page_title' | 'page_description'; path: string; current: string; value: string; onChange: (v: string) => void; limit: number; multiline?: boolean; suggest?: boolean; hint?: string; placeholder?: string }

const inp: React.CSSProperties = { width: '100%', padding: '8px 10px', borderRadius: '8px', border: '1px solid var(--line, #2a3a44)', background: 'transparent', color: 'inherit', fontSize: '13px' }

export default function GuardedText({ eventId, kind, path, current, value, onChange, limit, multiline, suggest: canSuggest = true, hint, placeholder }: Props) {
  const [findings, setFindings] = useState<Finding[]>([])
  const [numbers, setNumbers] = useState<string[]>([])
  const [opts, setOpts] = useState<Option[] | null>(null)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const [analysis, setAnalysis] = useState<Analysis | null>(null)
  const [instruction, setInstruction] = useState('')
  const [askOpen, setAskOpen] = useState(false)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(() => {
    if (timer.current) clearTimeout(timer.current)
    if (!value.trim()) { timer.current = setTimeout(() => { setFindings([]); setNumbers([]) }, 0); return }
    timer.current = setTimeout(() => {
      fetch('/api/events/website-admin/content', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ event_id: eventId, action: 'check', items: [{ key: 'f', text: value }] }) })
        .then(r => r.json()).then(d => { const r = d.results?.[0]; setFindings(r?.findings ?? []); setNumbers(r?.unapprovedNumbers ?? []) }).catch(() => {})
    }, 600)
    return () => { if (timer.current) clearTimeout(timer.current) }
  }, [value, eventId])

  async function suggest() {
    setBusy(true); setErr(''); setOpts(null)
    const r = await fetch('/api/events/website-admin/content', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ event_id: eventId, action: 'generate', kind, path, current: value || current, instruction }) })
    const d = await r.json().catch(() => ({}))
    setBusy(false)
    if (!r.ok) setErr(d.error ?? 'Could not generate.'); else { setOpts(d.options ?? []); setAnalysis(d.analysis ?? null) }
  }

  const Tag = multiline ? 'textarea' : 'input'
  const over = value.length > limit
  return (
    <div style={{ display: 'grid', gap: '6px' }}>
      <Tag style={{ ...inp, ...(multiline ? { minHeight: '54px' } : {}) }} placeholder={placeholder ?? (current || (kind === 'page_title' ? 'Title' : 'Description'))} value={value} onChange={e => onChange(e.target.value)} maxLength={multiline ? 320 : Math.max(limit, 120)} />
      <div style={{ display: 'flex', gap: '10px', alignItems: 'center', flexWrap: 'wrap', fontSize: '11px', color: over ? 'var(--red, #c0392b)' : 'var(--ink3)' }}>
        <span>{value.length}/{limit} characters{hint ? ` ${hint}` : ' shown in Google'}{value ? '' : current ? ` · now: ${current}` : ''}</span>
        {canSuggest && <Button variant="ghost" onClick={() => setAskOpen(o => !o)} disabled={busy}>{busy ? 'Writing…' : 'Suggest with AI'}</Button>}
      </div>
      {askOpen && (
        <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
          <input style={{ ...inp, flex: 1, minWidth: '200px' }} placeholder="Anything to steer it? (optional, e.g. mention the call for speakers)" value={instruction} onChange={e => setInstruction(e.target.value)} />
          <Button variant="teal" onClick={suggest} disabled={busy}>{busy ? 'Reading the page, then writing…' : 'Write 3 options'}</Button>
        </div>)}
      {err && <div style={{ fontSize: '12px', color: 'var(--red, #c0392b)' }}>{err}</div>}
      {opts && analysis && analysis.page_type && <div style={{ fontSize: '12px', color: 'var(--ink3)' }}>Understood as: <strong>{analysis.page_type}</strong>{analysis.purpose ? ` · ${analysis.purpose}` : ''}{analysis.search_intent ? ` · found by: ${analysis.search_intent}` : ''}</div>}
      {opts && (opts.length === 0 ? <div style={{ fontSize: '12px', color: 'var(--ink3)' }}>No options came back. Try again.</div> : opts.map((o, i) => (
        <div key={i} style={{ border: '1px solid var(--line, #2a3a44)', borderRadius: '8px', padding: '8px 10px', display: 'grid', gap: '4px' }}>
          <div style={{ fontSize: '13px' }}>{o.text}</div>
          <div style={{ display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap', fontSize: '11px', color: 'var(--ink3)' }}>
            <span>{o.text.length}/{limit}</span>
            {o.findings.length === 0 && o.unapprovedNumbers.length === 0 ? <Badge color="teal">follows the guidelines</Badge> : <Badge color="amber">{o.findings.length + (o.unapprovedNumbers.length ? 1 : 0)} to review</Badge>}
            <Button variant="ghost" onClick={() => { onChange(o.text); setOpts(null) }}>Use this</Button>
          </div>
        </div>)))}
      {(findings.length > 0 || numbers.length > 0) && (
        <div style={{ display: 'grid', gap: '3px' }}>
          {findings.map((f, i) => <div key={i} style={{ fontSize: '12px', color: f.severity === 'error' ? 'var(--red, #c0392b)' : 'var(--amber, #d68910)' }}>{f.severity === 'error' ? 'Breaks a guideline' : 'Check'}: {f.message} (&ldquo;{f.match}&rdquo;){f.suggested_fix ? ` → use ${f.suggested_fix}` : ''}</div>)}
          {numbers.length > 0 && <div style={{ fontSize: '12px', color: 'var(--amber, #d68910)' }}>Number(s) not in the approved figures: {numbers.join(', ')}</div>}
        </div>)}
    </div>
  )
}
