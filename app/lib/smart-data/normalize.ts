// Pure helpers for matching people and companies. No I/O.

/** The profile slug of a normal LinkedIn link, lower-case. Null for anything else (company pages, Sales Navigator links). */
export function linkedinKey(url: string | null | undefined): string | null {
  const m = String(url ?? '').trim().match(/^(?:https?:\/\/)?(?:[a-z]{2,3}\.)?linkedin\.com\/in\/([^/?#\s]+)/i)
  if (!m) return null
  let slug = m[1]
  try { slug = decodeURIComponent(slug) } catch { /* keep the encoded form */ }
  return slug.toLowerCase()
}
export const linkedinUrl = (key: string) => `https://www.linkedin.com/in/${encodeURIComponent(key)}`
export const isSalesNavigator = (url: string) => /linkedin\.com\/sales\//i.test(url)

export const nameKey = (s: string | null | undefined) =>
  String(s ?? '').normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()

export function emailOf(s: string | null | undefined): string | null {
  const e = String(s ?? '').trim().toLowerCase()
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e) ? e : null
}

export function domainOf(s: string | null | undefined): string | null {
  const host = String(s ?? '').trim().toLowerCase().replace(/^[a-z]+:\/\//, '').split(/[/?#]/)[0].replace(/^www\./, '').replace(/:\d+$/, '')
  return /^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(host) ? host : null
}
