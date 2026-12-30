// Which target a lead gets (PRD phase 2A, 2.2 to 2.4). Pure: the pages and the server use the same rules, so the server refuses what the page would not offer.
export const TARGETS = ['delegate', 'bespoke_delegate', 'vendor', 'speaker', 'media', 'partner', 'investor', 'startup'] as const
export const TARGET_LABEL: Record<string, string> = { delegate: 'Delegate Target', bespoke_delegate: 'Bespoke Delegate Target', vendor: 'Vendor Target', speaker: 'Speaker Target', media: 'Media Target', partner: 'Partnership Target', investor: 'Investor Target', startup: 'Startup Target' }
/** A bespoke event uses the bespoke delegate field in place of the normal one. */
export const targetsFor = (type: string | null): string[] => TARGETS.filter(f => f !== (type === 'bespoke' ? 'delegate' : 'bespoke_delegate'))
const forEvent = (field: string, type: string | null) => (field === 'delegate' || field === 'bespoke_delegate' ? (type === 'bespoke' ? 'bespoke_delegate' : 'delegate') : field)

/** The starting table; Settings holds the real one. A department that is not in it chooses for itself. */
export const DEPARTMENT_TARGETS: Record<string, string> = { 'Delegate Sales': 'delegate', 'Sponsorship Sales': 'vendor', Production: 'speaker', 'Media & PR': 'media', Partnership: 'partner', 'Investor Connect': 'investor' }
/** The target fields someone may use for an event. One means it is filled in for them; several means they choose. */
export function fieldsFor(department: string | null, choosesAnyway: boolean, table: Record<string, string>, type: string | null): string[] {
  const fixed = choosesAnyway ? null : table[department?.trim() ?? '']
  return fixed && (TARGETS as readonly string[]).includes(fixed) ? [forEvent(fixed, type)] : targetsFor(type)
}

export const PURPOSE_FIELD: Record<string, string> = { delegate: 'delegate', bespoke_delegate: 'bespoke_delegate', speaker: 'speaker', sponsor: 'vendor', partner: 'partner', media: 'media', investor: 'investor', startup: 'startup' }
/** The target field of a request: from its purpose, or chosen for "other". */
export function requestField(purpose: string, chosen: string | null, type: string | null): { purpose: string; field: string } | { error: string } {
  if (purpose === 'other') return chosen && targetsFor(type).includes(chosen) ? { purpose, field: chosen } : { error: 'Choose which HubSpot target these contacts get.' }
  if (purpose === 'bespoke_delegate' && type !== 'bespoke') return { error: 'Only bespoke events have bespoke delegates.' }
  const field = Object.hasOwn(PURPOSE_FIELD, purpose) ? PURPOSE_FIELD[purpose] : null
  if (!field) return { error: 'Choose what the data is for.' }
  return { purpose: field === 'delegate' && type === 'bespoke' ? 'bespoke_delegate' : purpose, field: forEvent(field, type) }
}

export interface TargetValue { id: string; label: string; variant: string | null; /** HubSpot has it, so it can be written on a contact */ sent?: boolean }
export interface EventTarget { confirmed: TargetValue[]; suggested: TargetValue[] }
/** Why this choice is not complete, or null. One confirmed value needs no choice; Free and Paid do, and nothing is chosen for them. */
export function choiceProblem(t: EventTarget | undefined, values: string[], ask: boolean): string | null {
  const c = t?.confirmed ?? []
  if (c.length === 1) return null
  if (c.length > 1) return c.some(v => values.includes(v.id)) ? null : `Choose ${c.map(v => v.label).join(', ').replace(/, ([^,]*)$/, ' or $1')}. More than one is possible.`
  return ask || (t?.suggested ?? []).some(v => values.includes(v.id)) ? null : 'This event has no target yet. Choose a suggestion, or ask DRT to set it up.'
}
export type Resolved = { state: 'ready' | 'not_in_hubspot' | 'choose' | 'none'; values: TargetValue[] }
/** The values a lead really gets: only confirmed ones count, whatever was picked before the event was set up. */
export function resolve(confirmed: TargetValue[], wanted: string[]): Resolved {
  const hit = confirmed.filter(v => wanted.includes(v.id)), values = hit.length ? hit : confirmed.length === 1 ? confirmed : []
  return { state: values.length ? (values.every(v => v.sent) ? 'ready' : 'not_in_hubspot') : confirmed.length ? 'choose' : 'none', values }
}
/** For people who were looked up before the event was set up. Free or Paid, or a target that still has open suggestions, is never decided for them. */
export function resolveWaiting(t: EventTarget, wanted: string[]): TargetValue[] {
  const hit = t.confirmed.filter(v => wanted.includes(v.id))
  return hit.length ? hit : t.confirmed.length === 1 && !t.confirmed[0].variant && !t.suggested.length ? t.confirmed : []
}
export const TARGET_WAITS: Record<Exclude<Resolved['state'], 'ready'>, string> = {
  none: 'This event has no HubSpot target for this purpose yet. DRT sets it on "Events and targets".', choose: 'This event has more than one target value. Choose which these contacts get.', not_in_hubspot: 'The target value is not in HubSpot yet. It has to be sent there first, on "Fields and values".',
}
