// Speaker Proposals keeps one name field; a data request needs a first and a last name. Pure.
import type { PersonInput } from './requests'

const TITLE = /^(h\.?\s?e\.?|his excellency|her excellency|dr|prof|professor|eng|engr|mr|mrs|ms|miss|sir|lt|col|colonel|maj|major|gen|general|brig|brigadier|capt|captain|sheikh|sheikha)\.?\s+/i
export function splitName(full: string): { firstName: string; lastName: string } {
  let s = full.split(',')[0].replace(/\(.*?\)/g, ' ').replace(/\s+/g, ' ').trim()
  while (TITLE.test(s) && s.replace(TITLE, '').includes(' ')) s = s.replace(TITLE, '')
  const [first, ...rest] = s.split(' ')
  return { firstName: first ?? '', lastName: rest.join(' ') }
}
export type ProposalCard = { name?: string | null; title?: string | null; organization?: string | null; linkedin_url?: string | null }
/** Only what a request needs. The nationality on the card is not where someone lives, so it is not sent as their country. */
export function speakerPerson(card: ProposalCard, input: { name?: string | null; designation?: string | null; company?: string | null; linkedin?: string | null }): PersonInput {
  const link = [card.linkedin_url, input.linkedin].find(l => l && /linkedin\.com\/in\//i.test(l)), company = card.organization || input.company, jobTitle = card.title || input.designation
  return { ...splitName(card.name || input.name || ''), ...(company ? { company } : {}), ...(jobTitle ? { jobTitle } : {}), ...(link ? { linkedinUrl: link } : {}) }
}

export type SpeakerState = 'not_sent' | 'with_drt' | 'ready' | 'not_found'
export const SPEAKER_STATE: Record<SpeakerState, string> = { not_sent: 'Not sent', with_drt: 'With DRT', ready: 'Contact details ready', not_found: 'Not found' }
/** What the producer sees next to a speaker. `person` is their row in the request, if there is one. */
export function speakerState(claimed: boolean, person: { status: string; hasEmail: boolean } | null, requestDone: boolean): SpeakerState {
  if (!claimed) return 'not_sent'
  if (!person) return 'with_drt'
  if (person.hasEmail && ['ready', 'duplicate', 'blocked'].includes(person.status)) return 'ready'
  if (['dropped', 'excluded'].includes(person.status) || requestDone) return 'not_found'
  return 'with_drt'
}
