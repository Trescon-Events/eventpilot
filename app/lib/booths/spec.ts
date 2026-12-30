/* What each booth type must send, with the exact print sizes from the exhibitor booth guidelines (2026 PDFs: 1x2 Startup Pod, 2x2, 3x3).
   Pure data and checks, shared by the exhibitor page, the team page and the APIs. */

export type BoothType = '1x2' | '2x2' | '3x3'
export type BoothStatus = 'waiting' | 'submitted' | 'changes' | 'approved'
export const BOOTH_TYPES: BoothType[] = ['1x2', '2x2', '3x3']
export const BOOTH_LABEL: Record<BoothType, string> = {
  '1x2': 'Startup Pod (1 sqm x 2 sqm)', '2x2': 'Exhibition Booth (2 sqm x 2 sqm)', '3x3': 'Exhibition Booth (3 sqm x 3 sqm)',
}

export type SlotKind = 'logo' | 'artwork' | 'reference'
export type Slot = { key: string; label: string; group: string; kind: SlotKind; size?: string; help?: string; required: boolean }

export const ACCEPT: Record<SlotKind, string[]> = {
  logo: ['ai', 'eps', 'svg', 'pdf'],
  artwork: ['ai', 'pdf', 'eps'],
  reference: ['pdf', 'jpg', 'jpeg', 'png'],
}
export const MAX_FILE_BYTES = 1024 * 1024 * 1024 // 1 GB, as on the old form

const LOGO: Slot = { key: 'logo', label: 'Company logo', group: 'Company', kind: 'logo', required: true }
const REFERENCE: Slot = { key: 'reference', label: 'Final artwork for reference', group: 'Reference', kind: 'reference', required: true, help: 'A JPG or PDF of the finished design, so we can check that nothing is missing.' }
const wall = (key: string, label: string, size: string, help?: string): Slot => ({ key, label, group: 'Walls', kind: 'artwork', size, required: true, help })
const COUNTER: Slot[] = [
  { key: 'counter_left', label: 'Counter left', group: 'Counter', kind: 'artwork', size: '50 cm wide x 100 cm high', required: true },
  { key: 'counter_front', label: 'Counter front', group: 'Counter', kind: 'artwork', size: '100 cm wide x 100 cm high', required: true },
  { key: 'counter_right', label: 'Counter right', group: 'Counter', kind: 'artwork', size: '50 cm wide x 100 cm high', required: true },
]
const outer: Slot = { key: 'outer_wall', label: 'Outer side wall', group: 'Corner booth', kind: 'artwork', size: '50 cm wide x 300 cm high', required: true, help: 'Your booth is a corner booth, so its outer side wall is branded too.' }

export function slotsFor(type: BoothType, isCorner: boolean): Slot[] {
  if (type === '1x2') return [LOGO,
    { key: 'top_banner', label: 'Top banner', group: 'Pod', kind: 'artwork', size: '100 cm wide x 170 cm high', required: true },
    { key: 'bottom_banner', label: 'Bottom banner', group: 'Pod', kind: 'artwork', size: '100 cm wide x 100 cm high', required: true },
    REFERENCE]
  const walls = type === '2x2'
    ? [wall('inside_left', 'Inside left wall', '50 cm wide x 250 cm high'), wall('inside_right', 'Inside right wall', '50 cm wide x 250 cm high'),
      wall('back_wall', 'Back wall', '200 cm wide x 250 cm high', 'Leave space for the 43" TV mounted on this wall.')]
    : [wall('top_banner', 'Top banner', '300 cm wide x 50 cm high'), wall('inside_left', 'Inside left wall', '50 cm wide x 250 cm high'), wall('inside_right', 'Inside right wall', '50 cm wide x 250 cm high'),
      wall('back_wall', 'Back wall', '300 cm wide x 250 cm high', 'Leave space for the 42" TV mounted on this wall.')]
  return [LOGO, ...walls, ...COUNTER, ...(isCorner ? [outer] : []), REFERENCE]
}

export const extOf = (name: string): string => (name.includes('.') ? name.split('.').pop()!.toLowerCase() : '')

/** Why this file can't go in this slot, or null when it can. */
export function fileProblem(slot: Slot, name: string, size: number): string | null {
  if (!ACCEPT[slot.kind].includes(extOf(name))) return `${slot.label}: please send ${ACCEPT[slot.kind].map(e => `.${e}`).join(', ')}.`
  if (!Number.isSafeInteger(size) || size <= 0) return `${slot.label}: this file is empty.`
  if (size > MAX_FILE_BYTES) return `${slot.label}: the file is larger than 1 GB.`
  return null
}

/** Does the start of the file match its extension? Stops a renamed program or web page being passed off as artwork. */
export function contentMatches(ext: string, head: Uint8Array): boolean {
  const b = Buffer.from(head), text = b.toString('latin1')
  const pdf = text.includes('%PDF-'), ps = text.startsWith('%!PS') || b.subarray(0, 4).equals(Buffer.from([0xc5, 0xd0, 0xd3, 0xc6]))
  switch (ext) {
    case 'pdf': return pdf
    case 'ai': return pdf || ps
    case 'eps': return ps
    case 'svg': return /^(\xef\xbb\xbf)?\s*<(\?xml|svg|!--|!doctype svg)/i.test(text)
    case 'jpg': case 'jpeg': return b.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]))
    case 'png': return b.subarray(0, 4).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47]))
    default: return false
  }
}

/** Labels of required files that haven't arrived. */
export const missingSlots = (type: BoothType, isCorner: boolean, ready: string[]): string[] =>
  slotsFor(type, isCorner).filter(s => s.required && !ready.includes(s.key)).map(s => s.label)

/** Exhibitors can change files before submitting, and again when the team asks for changes. */
export const canEdit = (status: BoothStatus): boolean => status === 'waiting' || status === 'changes'

export type NewBooth = { company_name: string; booth_type: BoothType; booth_number: string | null; is_corner: boolean }
/** One booth per line: "Company, 2x2, A-10, corner". Number and corner are optional. A company name may itself contain commas. */
export function parseBoothLines(text: string): { booths: NewBooth[]; errors: string[] } {
  const booths: NewBooth[] = [], errors: string[] = []
  text.split(/\r?\n/).map(l => l.trim()).filter(Boolean).forEach(line => {
    const cells = line.split(/\t|,/).map(c => c.trim())
    const at = cells.findIndex((c, i) => i > 0 && /^(1\s*x\s*2|2\s*x\s*2|3\s*x\s*3)$/i.test(c))
    const company = cells.slice(0, at).filter(Boolean).join(', ')
    if (at < 1 || !company) { errors.push(`"${line.slice(0, 80)}": write the company, then 1x2, 2x2 or 3x3.`); return }
    const rest = cells.slice(at + 1).filter(Boolean)
    const type = cells[at].toLowerCase().replace(/\s/g, '') as BoothType
    const corner = rest.some(c => /^corner$/i.test(c))
    if (corner && type === '1x2') { errors.push(`"${line.slice(0, 80)}": a Startup Pod has no corner wall.`); return }
    booths.push({ company_name: company.slice(0, 200), booth_type: type, booth_number: rest.find(c => !/^corner$/i.test(c))?.slice(0, 40) ?? null, is_corner: corner })
  })
  return { booths, errors }
}

export const TERMS = 'I understand that the creatives submitted in this form will be forwarded to the third party vendor who will be building the exhibition booth. A mock-up will be shared for Client approval before printing. I agree to coordinate with the vendor for any further clarifications and/or changes in design.'
