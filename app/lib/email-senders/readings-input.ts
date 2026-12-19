/* Hand-entered reputation readings (Google Postmaster has no simple key API; Mailivery's list API is not usable on our account, so the numbers are read off its dashboard).
   Everything is stored in email_reputation_readings (source, metric, text value). This file only validates what a person typed. */
export type ReadingKind = 'postmaster' | 'mailivery_health' | 'placement'
export type ReadingRow = { source: 'postmaster' | 'mailivery'; metric: string; value: string; read_at?: string }
export type Placement = { inbox: number; spam: number; other: number }

const pct = (v: unknown) => {
  if (!(typeof v === 'number' || (typeof v === 'string' && v.trim() !== ''))) return null   // a missing value must not count as 0
  const n = Number(v); return Number.isInteger(n) && n >= 0 && n <= 100 ? n : null
}

export function parseReading(b: Record<string, unknown>): { ok: true; row: ReadingRow; label: string } | { ok: false; error: string } {
  const kind = (b.kind ?? 'postmaster') as ReadingKind
  if (kind === 'postmaster') {
    const rating = String(b.rating ?? '').toLowerCase()
    return ['high', 'medium', 'low', 'bad'].includes(rating)
      ? { ok: true, row: { source: 'postmaster', metric: 'domain_reputation', value: rating }, label: `Google Postmaster rating: ${rating}` }
      : { ok: false, error: 'Choose a Postmaster rating.' }
  }
  if (kind === 'mailivery_health') {
    const n = pct(b.score)
    return n === null ? { ok: false, error: 'The Mailivery health score must be a whole number from 0 to 100.' }
      : { ok: true, row: { source: 'mailivery', metric: 'health_score', value: String(n) }, label: `Mailivery health score: ${n}` }
  }
  if (kind === 'placement') {
    const inbox = pct(b.inbox), spam = pct(b.spam), other = pct(b.other ?? 0)
    if (inbox === null || spam === null || other === null) return { ok: false, error: 'Inbox, spam and other must each be a whole number from 0 to 100.' }
    if (inbox + spam + other > 100) return { ok: false, error: 'Inbox, spam and other add up to more than 100%.' }
    const day = typeof b.tested_on === 'string' ? b.tested_on : ''
    if (day && !/^\d{4}-\d{2}-\d{2}$/.test(day)) return { ok: false, error: 'The test date is not valid.' }
    if (day && new Date(day + 'T12:00:00Z').getTime() > Date.now() + 86400000) return { ok: false, error: 'The test date cannot be in the future.' }
    const value: Placement = { inbox, spam, other }
    return { ok: true, row: { source: 'mailivery', metric: 'inbox_placement', value: JSON.stringify(value), ...(day ? { read_at: `${day}T12:00:00Z` } : {}) }, label: `Inbox placement test: ${inbox}% inbox, ${spam}% spam, ${other}% other` }
  }
  return { ok: false, error: 'Unknown reading type.' }
}

export function parsePlacement(value: string | null): Placement | null {
  try { const v = JSON.parse(value ?? '') as Placement; return [v.inbox, v.spam, v.other].every(n => Number.isInteger(n)) ? v : null } catch { return null }
}
export const placementColor = (p: Placement) => (p.inbox >= 85 ? 'teal' : p.inbox >= 60 ? 'amber' : 'red') as 'teal' | 'amber' | 'red'
