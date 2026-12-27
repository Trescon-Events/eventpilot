/* The ONE edit the automatic fixer is allowed to make: set the canonical tag of a page to that site's own main address.
   Pure and strict so it can be checked by a machine instead of a person: the result must differ from the original by exactly that one tag. */
const CANON_RE = /<link\b[^>]*\brel\s*=\s*["']canonical["'][^>]*>/gi

export type FixResult = { ok: true; html: string; changed: boolean; was: string | null } | { ok: false; reason: string }

export function canonicalHref(domain: string): string { return `https://${domain}/` }

export function setCanonical(html: string, domain: string): FixResult {
  if (!/^[a-z0-9.-]+\.[a-z]{2,}$/.test(domain)) return { ok: false, reason: 'The domain is not a plain domain name.' }
  const tag = `<link rel="canonical" href="${canonicalHref(domain)}" />`
  const existing = html.match(CANON_RE) ?? []
  if (existing.length > 1) return { ok: false, reason: 'The page already has more than one canonical tag; a person should look.' }
  let out: string; let was: string | null = null
  if (existing.length === 1) {
    was = /href\s*=\s*["']([^"']*)["']/i.exec(existing[0])?.[1] ?? null
    if (was === canonicalHref(domain)) return { ok: true, html, changed: false, was }
    out = html.replace(existing[0], tag)
  } else {
    const head = html.search(/<\/head\s*>/i)
    if (head < 0) return { ok: false, reason: 'The file has no </head>: it is a template or fragment, so it is not changed automatically.' }
    out = html.slice(0, head) + tag + '\n' + html.slice(head)
  }
  // Machine review: removing the one tag we touched from both versions must leave identical text, and the size change must be tiny.
  const strip = (s: string) => s.replace(CANON_RE, '').replace(/\n(?=<\/head)/i, '')
  if (strip(out) !== strip(html).replace(/\n(?=<\/head)/i, '') && strip(out) !== strip(html)) return { ok: false, reason: 'The change would touch more than the canonical tag.' }
  if (Math.abs(out.length - html.length) > 400) return { ok: false, reason: 'The change is larger than a single tag.' }
  return { ok: true, html: out, changed: true, was }
}
