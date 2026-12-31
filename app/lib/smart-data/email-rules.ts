// PRD 4.2: MillionVerifier first, ZeroBounce for the ones it cannot settle. Pure.
/* 'good' and 'risky' are both used and sent alike; nobody is shown the difference (Madhu, 30 Dec 2026: HubSpot looks after deliverability). 'risky' = the mail server accepts every address.
   It is kept apart only so an address we worked out ourselves is never taken as confirmed by such a server. */
export type EmailStatus = 'good' | 'risky' | 'unknown' | 'invalid'
export interface MvResult { result: string; quality: string }
export interface ZbResult { status: string; /** why, for do_not_mail */ sub?: string }

/** Settled by MillionVerifier alone, or null when ZeroBounce has to decide. */
export function mvSettles(mv: MvResult | null): EmailStatus | null {
  if (!mv) return null
  if (mv.result === 'ok' && mv.quality === 'good') return 'good'
  if (mv.result === 'disposable') return 'invalid'
  return null
}

export function zbStatus(zb: ZbResult): EmailStatus {
  const s = zb.status.toLowerCase()
  if (s === 'valid') return 'good'
  if (s === 'catch-all' || s === 'catchall') return 'risky'
  const sub = zb.sub?.toLowerCase()
  if (s === 'do_not_mail' && sub === 'role_based') return 'good'   // a shared-style address such as md@ or info@: it exists
  if (s === 'do_not_mail' && sub === 'role_based_catch_all') return 'risky'
  if (s === 'invalid' || s === 'spamtrap' || s === 'abuse' || s === 'do_not_mail') return 'invalid'
  return 'unknown'
}

/** An unfinished check is reused for a day, then tried again. A "do not mail" saved without its reason is asked once more. */
export const zbReusable = (v: ZbResult, age: number) => v.status.toLowerCase() === 'do_not_mail' ? v.sub !== undefined : v.status !== 'unknown' || age < 864e5

/** Final verdict. A check that did not finish is 'unknown', never a guess of good. */
export function verdict(mv: MvResult | null, zb: ZbResult | null): EmailStatus {
  const first = mvSettles(mv)
  if (first) return first
  if (zb) {
    const s = zbStatus(zb)
    if (s !== 'unknown') return s
  }
  if (mv?.result === 'invalid') return 'invalid'
  if (mv?.result === 'catch_all') return 'risky'
  return 'unknown'
}
