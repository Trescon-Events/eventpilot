/* Client-safe threshold constants and validation (no database import). */
export const THRESHOLD_DEFAULTS = { expiry_warn_days: 30, expiry_critical_days: 7, dns_warn_score: 28, dns_critical_score: 20 } as const
export type Thresholds = { -readonly [K in keyof typeof THRESHOLD_DEFAULTS]: number }
export const THRESHOLD_LABEL: Record<keyof Thresholds, string> = {
  expiry_warn_days: 'Warn this many days before a domain expires', expiry_critical_days: 'Urgent alert this many days before it expires',
  dns_warn_score: 'Warn when the DNS score (out of 40) falls below', dns_critical_score: 'Urgent alert when the DNS score falls below',
}
export const RANGE: Record<keyof Thresholds, [number, number]> = { expiry_warn_days: [8, 365], expiry_critical_days: [1, 60], dns_warn_score: [1, 40], dns_critical_score: [0, 39] }

export function validateThresholds(b: Record<string, unknown>): { ok: true; v: Partial<Thresholds> } | { ok: false; error: string } {
  const v: Partial<Thresholds> = {}
  for (const k of Object.keys(THRESHOLD_DEFAULTS) as (keyof Thresholds)[]) {
    if (b[k] === undefined) continue
    const n = Number(b[k]); const [lo, hi] = RANGE[k]
    if (!Number.isInteger(n) || n < lo || n > hi) return { ok: false, error: `${THRESHOLD_LABEL[k]}: enter a whole number from ${lo} to ${hi}.` }
    v[k] = n
  }
  const all = { ...THRESHOLD_DEFAULTS, ...v }
  if (all.expiry_critical_days >= all.expiry_warn_days) return { ok: false, error: 'The urgent expiry days must be fewer than the warning days.' }
  if (all.dns_critical_score >= all.dns_warn_score) return { ok: false, error: 'The urgent DNS score must be lower than the warning score.' }
  return { ok: true, v }
}

