/* Pure rules for the monthly domain renewal review (no database). On/after the 15th a round opens for the domains expiring NEXT calendar month, so even a
   domain expiring on the 1st gives the team at least two weeks. Reviewers answer keep/discard; when all have submitted (or the deadline passes) the admins get the list. */
export const OPEN_DAY = 15
export const DEADLINE_DAYS = 10   // opened on the 15th -> due on the 25th
const DAY = 86_400_000

export const shouldOpen = (now: Date) => now.getUTCDate() >= OPEN_DAY
/** First day of next calendar month, as YYYY-MM-DD (UTC). */
export function nextCycleMonth(now: Date): string {
  const y = now.getUTCFullYear(), m = now.getUTCMonth()
  return new Date(Date.UTC(m === 11 ? y + 1 : y, (m + 1) % 12, 1)).toISOString().slice(0, 10)
}
export function inMonth(date: string | null, cycleMonth: string): boolean { return !!date && date.slice(0, 7) === cycleMonth.slice(0, 7) }
export const monthLabel = (cycleMonth: string) => new Date(cycleMonth + 'T12:00:00Z').toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' })
export const dueAt = (opened: Date) => new Date(opened.getTime() + DEADLINE_DAYS * DAY)

/** Which reminder (3 or 7 days after opening) is due now, given what was already sent. */
export function reminderDue(openedAt: Date, now: Date, sent3: boolean, sent7: boolean): 3 | 7 | null {
  const d = Math.floor((now.getTime() - openedAt.getTime()) / DAY)
  if (d >= 7 && !sent7) return 7
  if (d >= 3 && !sent3) return 3
  return null
}

export type Decision = { staff_id: string; decision: 'keep' | 'discard'; comment: string | null }
export type Verdict = { keep: number; discard: number; waiting: number; verdict: 'keep' | 'discard' | 'conflict' | 'pending' }
/** Combined answer for one domain. Any disagreement is a conflict for the admins to settle; nobody's answer is overridden. Unanswered stays 'pending'. */
export function verdictFor(decisions: Decision[], reviewerIds: string[]): Verdict {
  const mine = decisions.filter(d => reviewerIds.includes(d.staff_id))
  const keep = mine.filter(d => d.decision === 'keep').length, discard = mine.filter(d => d.decision === 'discard').length
  const waiting = reviewerIds.length - keep - discard
  const verdict = keep && discard ? 'conflict' : waiting > 0 ? 'pending' : discard ? 'discard' : keep ? 'keep' : 'pending'
  return { keep, discard, waiting, verdict }
}
export const canSubmit = (domainIds: string[], mine: Decision[] & { domain_id?: string }[]) => domainIds.every(id => (mine as { domain_id?: string }[]).some(d => d.domain_id === id))
export function readyToFinalise(reviewerIds: string[], submitted: string[], due: Date, now: Date): { ready: boolean; incomplete: boolean } {
  const all = reviewerIds.every(r => submitted.includes(r))
  if (all) return { ready: true, incomplete: false }
  return now >= due ? { ready: true, incomplete: true } : { ready: false, incomplete: false }
}
/** What the admin has to do at the registrar once the team has decided. */
export function adminAction(verdict: Verdict['verdict'], autoRenew: boolean | null): string {
  if (verdict === 'conflict') return 'The reviewers disagree. Read the comments and decide.'
  if (verdict === 'discard') return autoRenew === false ? 'Let it lapse. Auto-renew is already off.' : 'Switch auto-renew OFF at the registrar so it lapses' + (autoRenew === null ? ' (auto-renew status unknown: check it).' : '.')
  if (verdict === 'keep') return autoRenew === true ? 'Keep. Auto-renew is on; confirm the card on file is valid.' : 'Renew it by hand' + (autoRenew === null ? ' (auto-renew status unknown) ' : ' (auto-renew is off) ') + 'before the expiry date, and consider switching auto-renew on.'
  return 'Not answered by every reviewer. Unanswered domains default to KEEP: renew unless the team says otherwise.'
}
