import { Check, Circle, LoaderCircle, X } from 'lucide-react'
import { Badge, Card } from '@/app/components/ui'
import { dim } from './Attention'

/* Progress of a job made of real steps: a bar, a percentage and one line per step. A step turns green only after the server said it is done. */
export type Step = { label: string; detail?: string; state: 'waiting' | 'running' | 'done' | 'failed' }
const mark = { waiting: <Circle size={18} color="var(--ink3)" />, running: <LoaderCircle size={18} color="var(--teal-mid)" className="animate-spin" />, done: <Check size={18} color="var(--teal-mid)" />, failed: <X size={18} color="var(--red)" /> }
const word = { waiting: 'not started', running: 'in progress', done: 'done', failed: 'stopped' }
export const clock = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`

export default function StepProgress({ title, steps, seconds, footer }: { title: string; steps: Step[]; seconds: number; footer?: React.ReactNode }) {
  const done = steps.filter(s => s.state === 'done').length, failed = steps.some(s => s.state === 'failed'), all = done === steps.length, pct = Math.round((100 * done) / steps.length), color = failed ? 'var(--red)' : 'var(--teal-mid)'
  return (
    <Card padded>
      <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}><div style={{ fontWeight: 800, fontSize: 16, flex: 1, minWidth: 200 }}>{title}</div><Badge color={failed ? 'red' : all ? 'teal' : 'amber'}>{failed ? 'stopped' : all ? 'completed' : 'in progress'}</Badge><span style={dim}>{clock(seconds)}</span></div>
      <div style={{ display: 'flex', gap: 12, alignItems: 'center', margin: '14px 0 6px' }}>
        <div role="progressbar" aria-label={title} aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct} style={{ flex: 1, height: 12, borderRadius: 6, background: 'var(--border)', overflow: 'hidden' }}><div style={{ height: 12, borderRadius: 6, width: `${pct}%`, background: color, transition: 'width .4s ease' }} /></div>
        <b style={{ minWidth: 44, textAlign: 'right' }}>{pct}%</b></div>
      <div aria-live="polite">{steps.map((s, i) => <div key={s.label} style={{ display: 'flex', gap: 12, alignItems: 'flex-start', padding: '9px 0', borderTop: i ? '1px solid var(--border-light)' : 'none', opacity: s.state === 'waiting' ? 0.6 : 1 }}>
        <span aria-hidden style={{ paddingTop: 1 }}>{mark[s.state]}</span><div style={{ flex: 1 }}><div style={{ fontWeight: 700, fontSize: 14 }}>{s.label}</div>{s.detail && <div style={{ ...dim, color: s.state === 'failed' ? 'var(--ink)' : 'var(--ink3)' }}>{s.detail}</div>}</div><span style={{ ...dim, whiteSpace: 'nowrap' }}>{word[s.state]}</span></div>)}</div>
      {footer && <div style={{ marginTop: 12 }}>{footer}</div>}
    </Card>)
}
