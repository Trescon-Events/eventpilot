// Compares HubSpot's list with ours (PRD phase 2A, 3.3 step 3 and 3.4). Pure. Nothing is ever dropped: what HubSpot has and we did not know is brought in,
// and what differs is flagged for a person, unless it is our own change still on its way.
import { sameText, wordKey, type Change, type Option } from './value-list'
import { readName } from './event-match'

export type Side = 'contact' | 'company'
export type State = 'absent' | 'waiting' | 'failed' | 'in_sync'
export type Flag = 'new' | 'label' | 'missing' | 'hidden' | 'shown'
export interface ValueRow {
  id: string; field: string; label: string; parent_id: string | null; active: boolean; variant: string | null; sort: number
  contact_value: string | null; contact_label: string | null; contact_hidden: boolean | null; contact_state: State
  company_value: string | null; company_label: string | null; company_hidden: boolean | null; company_state: State
  flag: Flag | null; flag_side: Side | null; flagged_at: string | null; error: string | null
}
export type Patch = Partial<Omit<ValueRow, 'id' | 'field'>>
export const at = (r: ValueRow, s: Side) => ({ value: r[`${s}_value`], label: r[`${s}_label`], hidden: r[`${s}_hidden`], state: r[`${s}_state`] })
const put = (s: Side, v: { value?: string; label?: string; hidden?: boolean; state?: State }): Patch => Object.fromEntries(Object.entries(v).map(([k, x]) => [`${s}_${k}`, x]))

/** What HubSpot must still be told about this value. Empty when both agree. */
export function changesOf(r: ValueRow, s: Side): Change[] {
  const h = at(r, s)
  if (h.state === 'absent' || h.value === null) return []
  if (h.label === null) return r.active ? [{ kind: 'add', value: h.value, label: r.label.trim() }] : []
  return [...(sameText(h.label, r.label) ? [] : [{ kind: 'label' as const, value: h.value, label: r.label.trim() }]), ...(!!h.hidden === !r.active ? [] : [{ kind: 'hidden' as const, value: h.value, hidden: !r.active }])]
}
export const waitingChanges = (rows: ValueRow[], s: Side) => rows.filter(r => at(r, s).state === 'waiting' || at(r, s).state === 'failed').flatMap(r => changesOf(r, s))

/** `first`: the first import takes HubSpot's list as it is, and flags nothing. */
export function reconcile(rows: ValueRow[], live: Option[], s: Side, first: boolean, now: string): { insert: Patch[]; update: { id: string; patch: Patch }[]; flagged: { label: string; flag: Flag }[] } {
  const insert: Patch[] = [], update: { id: string; patch: Patch }[] = [], flagged: { label: string; flag: Flag }[] = []
  const byValue = new Map(rows.filter(r => at(r, s).value !== null).map(r => [at(r, s).value!, r])), loose = new Map<string, ValueRow>()
  for (const r of rows) if (at(r, s).state === 'absent' || at(r, s).label === null) for (const k of [r.label, r.contact_value, r.company_value]) if (k) loose.set(wordKey(k), r)
  const taken = new Set<string>()
  live.forEach((o, sort) => {
    // A value we already hold for the other object, or are about to send, is the same value: tie them together.
    const r = byValue.get(o.value) ?? [o.value, o.label].map(k => loose.get(wordKey(k))).find(x => x && !taken.has(x.id) && !live.some(l => l.value === at(x, s).value))
    if (!r) {
      insert.push({ label: o.label, active: !o.hidden, variant: readName(o.label).variant, sort, ...put(s, { value: o.value, label: o.label, hidden: !!o.hidden, state: 'in_sync' }), ...(first ? {} : { flag: 'new', flag_side: s, flagged_at: now }) })
      if (!first) flagged.push({ label: o.label, flag: 'new' })
      return
    }
    taken.add(r.id)
    const h = at(r, s), next: ValueRow = { ...r, ...put(s, { value: o.value, label: o.label, hidden: !!o.hidden, state: h.state === 'absent' ? 'in_sync' : h.state }) }
    if (first && s === 'contact' && h.label === null && o.hidden) next.active = false   // retired in HubSpot before we came
    const open = changesOf(next, s), ours = h.state === 'waiting' || h.state === 'failed'
    let flag: Flag | null = null
    if (!open.length) { Object.assign(next, put(s, { state: 'in_sync' })); if (ours) next.error = null }
    else if (!ours) flag = open.some(c => c.kind === 'label') ? 'label' : o.hidden ? 'hidden' : 'shown'
    if (flag) { if (r.flag !== flag || r.flag_side !== s) { Object.assign(next, { flag, flag_side: s, flagged_at: now }); flagged.push({ label: r.label, flag }) } }
    else if (r.flag_side === s && r.flag !== 'new') Object.assign(next, { flag: null, flag_side: null, flagged_at: null })
    const patch = Object.fromEntries(Object.entries(next).filter(([k, v]) => v !== r[k as keyof ValueRow])) as Patch
    if (Object.keys(patch).length) update.push({ id: r.id, patch })
  })
  const there = new Set(live.map(o => o.value))
  for (const r of rows) {
    const h = at(r, s)
    if (taken.has(r.id) || h.label === null || h.value === null || there.has(h.value) || (r.flag === 'missing' && r.flag_side === s)) continue
    update.push({ id: r.id, patch: { flag: 'missing', flag_side: s, flagged_at: now } }); flagged.push({ label: r.label, flag: 'missing' })
  }
  return { insert, update, flagged }
}

/** Why this name cannot become a new value, or null. */
export function badName(raw: string, rows: ValueRow[], kind: string): string | null {
  const s = raw.trim()
  if (!s) return 'Give a name.'
  if (s.length > 100) return 'Use at most 100 characters.'
  if (/[;\u0000-\u001f]/.test(s)) return 'A semicolon cannot be used: HubSpot separates values with it.'
  if (kind === 'target' && /\b(19|20)\d\d\b|['’]\d\d\b|\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s*\d\d\b/i.test(s)) return 'Leave the year out: one value is used for every edition. EventPilot remembers which edition each person was found for.'
  const same = rows.find(r => [r.label, r.contact_value, r.company_value].some(x => x && wordKey(x) === wordKey(s)))
  return same ? `“${same.label.trim()}” is already in the list${same.active ? '' : ', but retired. Bring it back instead'}.` : null
}
