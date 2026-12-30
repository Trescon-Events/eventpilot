'use client'
import { choiceProblem, TARGET_LABEL, type EventTarget } from '@/app/lib/smart-data/target-rules'
import type { EventChoice } from '@/app/lib/smart-data/targets'
import { field as box, small } from './kit'

export interface Pick { values: string[]; ask: boolean }
export const NO_PICK: Pick = { values: [], ask: false }
export const eventKey = (e: { kind: string; id: string }) => `${e.kind}:${e.id}`
export const eventOption = (e: EventChoice) => ({ id: eventKey(e), label: e.name, sublabel: `${e.kind === 'umbrella' ? 'Umbrella event, ' : ''}${e.start ? e.start.split('-').reverse().join('/') : 'no dates yet'}` })
export const pickProblem = (t: EventTarget | undefined, p: Pick) => choiceProblem(t, p.values, p.ask)

/** One target of one event: shown when there is a single value, asked when there is a choice. Free and Paid are never pre-ticked. */
export default function TargetChoice({ event, field, value, onChange }: { event: EventChoice; field: string; value: Pick; onChange: (p: Pick) => void }) {
  const t = event.targets[field], confirmed = t?.confirmed ?? [], suggested = t?.suggested ?? [], tick = (id: string, on: boolean) => ({ values: on ? [...value.values, id] : value.values.filter(x => x !== id), ask: false })
  const boxes = (list: typeof confirmed) => list.map(v => <label key={v.id} style={{ display: 'flex', gap: 6, alignItems: 'center' }}><input type="checkbox" checked={value.values.includes(v.id)} onChange={e => onChange(tick(v.id, e.target.checked))} />{v.label}</label>)
  return (
    <div role="group" aria-label={`${TARGET_LABEL[field]} for ${event.name}`} style={{ display: 'grid', gap: 5, fontSize: 13 }}>
      <span><b>{TARGET_LABEL[field]}</b>{confirmed.length === 1 ? `: ${confirmed[0].label}` : ''}</span>
      {confirmed.length > 1 && <><span style={small}>Choose one or both.</span>{boxes(confirmed)}</>}
      {!confirmed.length && <>
        <span style={small}>{event.hold ? 'This event is on hold until it is clear which one is right.' : suggested.length ? 'Not confirmed for this event yet. Choose the right one, or ask DRT.' : 'Not set for this event yet.'} You can go on: the contacts wait until the target is set.</span>
        {boxes(suggested)}
        <label style={{ display: 'flex', gap: 6, alignItems: 'center' }}><input type="checkbox" checked={value.ask} onChange={e => onChange({ values: [], ask: e.target.checked })} />Ask DRT to set this up</label>
      </>}
    </div>
  )
}
export const chip = { ...box, padding: '4px 9px', cursor: 'pointer' } as const
