// Writes one dropdown list to HubSpot (PRD phase 2A, section 3.3). HubSpot replaces the WHOLE list on every write, and hundreds of lists and workflows use
// these values, so: start from the live list, change only what was asked, refuse anything shorter, and read it back. Pure: the caller gives the calls.
export interface Option { value: string; label: string; displayOrder?: number; hidden?: boolean; description?: string }
export type Change = { kind: 'add' | 'label'; value: string; label: string } | { kind: 'hidden'; value: string; hidden: boolean }
export class Refused extends Error {}
export class WriteFailed extends Error {}

/** Same word for a person: spaces (also the invisible kind) and capitals do not count. */
export const wordKey = (s: string) => s.normalize('NFKC').replace(/\s+/g, ' ').trim().toLowerCase()
/** Same text apart from spaces. */
export const sameText = (a: string, b: string) => a.normalize('NFKC').replace(/\s+/g, ' ').trim() === b.normalize('NFKC').replace(/\s+/g, ' ').trim()
const canon = (o: Option[]) => JSON.stringify(o.map(x => [x.value, x.label, !!x.hidden, x.displayOrder ?? null, x.description ?? '']).sort((a, b) => (String(a[0]) < String(b[0]) ? -1 : 1)))
export const sameList = (a: Option[], b: Option[]) => canon(a) === canon(b)

export function applyChanges(live: Option[], changes: Change[]): Option[] {
  const next = live.map(o => ({ ...o }))
  for (const c of changes) {
    const at = next.find(o => o.value === c.value)
    if (c.kind === 'add') {
      if (at) continue   // someone added the very same value in HubSpot meanwhile
      const twin = next.find(o => wordKey(o.label) === wordKey(c.label) || wordKey(o.value) === wordKey(c.value))
      if (twin) throw new Refused(`HubSpot already has “${twin.label.trim()}”.`)
      next.push({ value: c.value, label: c.label, hidden: false, displayOrder: Math.max(-1, ...next.map(o => o.displayOrder ?? -1)) + 1 })
    } else if (!at) throw new Refused(`“${c.value}” is no longer in HubSpot's list.`)
    else if (c.kind === 'hidden') at.hidden = c.hidden
    else at.label = c.label
  }
  return next
}

/** Why this list may not be sent, or null. Every live value must still be there, untouched unless a change asked for it. */
export function unsafe(live: Option[], next: Option[], changes: Change[]): string | null {
  if (!live.length) return 'HubSpot returned an empty list, which cannot be right.'
  if (next.length < live.length) return `The new list is shorter (${next.length}) than HubSpot's (${live.length}).`
  const now = new Map(next.map(o => [o.value, o]))
  if (now.size !== next.length) return 'The new list holds the same value twice.'
  const asked = new Set(changes.map(c => c.value))
  for (const o of live) {
    const n = now.get(o.value)
    if (!n) return `“${o.label.trim()}” would be lost.`
    if (!asked.has(o.value) && !sameList([o], [n])) return `“${o.label.trim()}” would be changed, which nobody asked for.`
  }
  const known = new Set(live.map(o => o.value))
  for (const o of next) if (!known.has(o.value) && !asked.has(o.value)) return `“${o.label.trim()}” would be added, which nobody asked for.`
  return null
}
export const applied = (list: Option[], c: Change) => { const o = list.find(x => x.value === c.value); return !!o && (c.kind === 'hidden' ? !!o.hidden === c.hidden : c.kind === 'add' || o.label === c.label) }

export interface WriteDeps {
  read(): Promise<Option[]>
  send(options: Option[]): Promise<{ status: number; message?: string }>
  /** keeps a dated copy of the list before it is touched */
  backup(options: Option[]): Promise<void>
  /** the list as HubSpot has it now: values we did not know are brought in */
  learn(options: Option[]): Promise<void>
  /** tells the module admins */
  alert(text: string): Promise<void>
}
const names = (o: Option[]) => o.map(x => `“${x.label.trim()}”`).join(', ')

/** Returns HubSpot's list after the write. Throws Refused when nothing was sent, WriteFailed when it was sent and did not work. */
export async function writeList(d: WriteDeps, changes: Change[]): Promise<Option[]> {
  for (let attempt = 0; attempt < 5; attempt++) {
    const live = await d.read()
    await d.backup(live)
    await d.learn(live)
    const next = applyChanges(live, changes), why = unsafe(live, next, changes)
    if (why) throw new Refused(`Nothing was sent. ${why}`)
    if (sameList(live, next)) return live
    if (!sameList(await d.read(), live)) continue   // it changed while we were getting ready: start again
    // "No answer" may still have worked, so what counts is what HubSpot holds afterwards.
    const sent = await d.send(next).catch(e => ({ status: 0, message: e instanceof Error ? e.message : 'no answer' }))
    let after = await d.read()
    const lost = live.filter(o => !after.some(x => x.value === o.value))
    if (lost.length) after = await putBack(d, live, lost)
    await d.learn(after)
    if (changes.every(c => applied(after, c))) return after
    if (sent.status === 401 || sent.status === 403) throw new WriteFailed('HubSpot did not allow it: the key may not edit field definitions.')
    throw new WriteFailed(`HubSpot did not take the change (${sent.status || 'no answer'}${sent.message ? `: ${sent.message.slice(0, 200)}` : ''}).`)
  }
  throw new Refused('Nothing was sent. The list keeps changing in HubSpot. Try again in a few minutes.')
}

/** Adds lost values back on top of what HubSpot holds NOW, so nothing added since is undone. */
async function putBack(d: WriteDeps, saved: Option[], lost: Option[]): Promise<Option[]> {
  let now = await d.read()
  for (let attempt = 0; attempt < 4; attempt++) {
    const gone = saved.filter(o => !now.some(x => x.value === o.value))
    if (!gone.length) break
    await d.send([...now, ...gone]).catch(() => undefined)
    now = await d.read()
  }
  const still = saved.filter(o => !now.some(x => x.value === o.value))
  await d.alert(still.length ? `After a write, HubSpot lost ${still.length} value(s) and they could NOT be put back: ${names(still)}. A copy of the full list is saved. Please look at once.` : `After a write, HubSpot had lost ${lost.length} value(s): ${names(lost)}. They were put back, and nothing is missing now.`)
  return now
}
