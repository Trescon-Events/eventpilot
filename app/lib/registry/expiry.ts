/* Pure helpers for credential expiry (no I/O, unit-tested). Dates are plain YYYY-MM-DD, compared in UTC. */
export type ExpiryStatus = 'none' | 'ok' | 'soon' | 'urgent' | 'expired'
export const REMIND_DAYS = [15, 3] as const

export function daysLeft(expiresOn: string, now: Date): number {
  const d = new Date(expiresOn + 'T00:00:00Z').getTime(); const t = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate())
  return Math.round((d - t) / 86_400_000)
}
export function statusOf(expiresOn: string | null | undefined, now: Date): ExpiryStatus {
  if (!expiresOn) return 'none'
  const n = daysLeft(expiresOn, now)
  return n < 0 ? 'expired' : n <= 3 ? 'urgent' : n <= 15 ? 'soon' : 'ok'
}
export type Reminded = { r15?: string | null; r3?: string | null; rExp?: string | null }
/** Which reminder (if any) is due now. Each fires once per expiry date, so renewing (a new date) re-arms them. */
export function dueReminder(expiresOn: string | null | undefined, sent: Reminded, now: Date): '15' | '3' | 'expired' | null {
  if (!expiresOn) return null
  const n = daysLeft(expiresOn, now)
  if (n < 0) return sent.rExp === expiresOn ? null : 'expired'
  if (n <= 3) return sent.r3 === expiresOn ? null : '3'
  if (n <= 15) return sent.r15 === expiresOn ? null : '15'
  return null
}
