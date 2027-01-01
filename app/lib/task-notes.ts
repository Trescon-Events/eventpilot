/* Splits a note into plain text and web addresses, so a screen can show the addresses as links. Only http(s): a note can be typed by anybody. */
export type NotePart = { text: string; href?: string }

export function noteParts(note: string): NotePart[] {
  const out: NotePart[] = []
  let at = 0
  for (const m of note.matchAll(/https?:\/\/[^\s<>"]+/gi)) {
    let url = m[0]
    // Punctuation after an address belongs to the sentence; a closing bracket belongs to it only when the address did not open one.
    for (;;) {
      const end = url.at(-1)!
      if (/[.,;:!?'\]]/.test(end) || (end === ')' && url.split('(').length < url.split(')').length)) url = url.slice(0, -1)
      else break
    }
    if (!/^https?:\/\/[^/]/i.test(url)) continue
    if (m.index > at) out.push({ text: note.slice(at, m.index) })
    out.push({ text: url, href: url })
    at = m.index + url.length
  }
  if (at < note.length) out.push({ text: note.slice(at) })
  return out
}
