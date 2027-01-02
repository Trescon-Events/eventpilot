/** Equal content, whatever the order of the fields: the database keeps them in its own order. Pure, so the screens can use it too. */
export function sameJson(a: unknown, b: unknown): boolean {
  if (a === b) return true
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object' || Array.isArray(a) !== Array.isArray(b)) return false
  const keys = (x: object) => Object.keys(x).filter(k => (x as Record<string, unknown>)[k] !== undefined)
  const ka = keys(a), kb = keys(b)
  return ka.length === kb.length && ka.every(k => sameJson((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]))
}
