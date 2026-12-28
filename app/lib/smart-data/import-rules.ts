// Rules for moving the Lovable data (PRD 9.2). Pure, so they can be tested. Used by scripts/smart-data/import-lovable.ts.
import type { EmailStatus } from './email-rules'
import { nameKey } from './normalize'

const RECORDED: Record<string, EmailStatus> = { good: 'good', risky: 'risky', 'catch-all': 'risky', unknown: 'unknown', bad: 'invalid', invalid: 'invalid', do_not_mail: 'invalid', spamtrap: 'invalid', abuse: 'invalid' }
export const recordedStatus = (s: string | null | undefined): EmailStatus | null => (s ? RECORDED[s.toLowerCase()] ?? 'unknown' : null)

/** The old email checker called an unfinished check "risky". Here it is what it was: unknown. */
export function checkerStatus(status: string | null | undefined, sub: string | null | undefined): EmailStatus {
  if (sub === 'unknown' || sub === 'network_error' || sub === 'error' || sub === 'api_error') return 'unknown'
  if (sub === 'catch_all') return 'risky'
  if (sub === 'invalid' || sub === 'disposable') return 'invalid'
  return recordedStatus(status) ?? 'unknown'
}

/** Two results that disagree and cannot be put in order. Never settles on the kinder one; unknown means "check again". */
export function cautious(a: EmailStatus, b: EmailStatus): EmailStatus {
  if (a === b) return a
  if (a === 'unknown') return b
  if (b === 'unknown') return a
  return a === 'invalid' || b === 'invalid' ? 'unknown' : 'risky'
}

export interface Check { status: EmailStatus; at: string | null }
/** `recorded` is what the contact record says, dated by its last enrichment (the check itself was not dated).
 *  `checker` has a true check date, so it wins when it is newer. */
export function importedEmail(recorded: Check | null, checker: Check | null): Check {
  if (!recorded && !checker) return { status: 'unknown', at: null }
  if (!recorded) return checker!
  if (!checker || checker.status === 'unknown') return recorded
  if (recorded.status === checker.status || recorded.status === 'unknown') return checker
  if (checker.at && (!recorded.at || checker.at >= recorded.at)) return checker
  return { status: cautious(recorded.status, checker.status), at: checker.at }
}

/** Could these be the same person's name? Blank names fit anything; otherwise they must share a word of 3+ letters or the same first or last word. */
export function namesFit(a: string, b: string): boolean {
  const x = nameKey(a), y = nameKey(b)
  if (!x || !y || x === y) return true
  const p = x.split(' '), q = y.split(' ')
  return p[0] === q[0] || p.at(-1) === q.at(-1) || p.some(w => w.length > 2 && q.includes(w))
}

/** Websites the old finder was sure of, or that came with a paid match. Anything else is kept aside, not used as fact (PRD 4.4). */
export const websiteConfirmed = (confidence: string | null | undefined, source: string | null | undefined) =>
  !confidence || ((confidence === 'high' || confidence === 'medium') && !/unverified|rejected/.test(source ?? ''))

/** Lovable split two HubSpot categories at their comma, and shortened one. */
const REJOIN: Record<string, string> = { tokens: 'Tokens, Cryptos & Digital Assets', 'cryptos digital assets': 'Tokens, Cryptos & Digital Assets', esg: 'ESG, Finance & Data Solutions', 'finance data solutions': 'ESG, Finance & Data Solutions', 'takaful technology': 'Takaful Tech' }
export const categoryName = (s: string) => REJOIN[nameKey(s)] ?? s.trim()
