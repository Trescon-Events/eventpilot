// PRD 4.2: MillionVerifier first, ZeroBounce for the ones it cannot settle. Pure.
export type EmailStatus = 'good' | 'risky' | 'unknown' | 'invalid'
export interface MvResult { result: string; quality: string }
export interface ZbResult { status: string }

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
  if (s === 'invalid' || s === 'spamtrap' || s === 'abuse' || s === 'do_not_mail') return 'invalid'
  return 'unknown'
}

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
