import type { Choices, FormChoice, PartKey } from './setup-flow'

/* What the browser sends for a step, reduced to what that step may hold. Anything unexpected makes the whole choice invalid (null) or is dropped. Pure. */
const text = (x: unknown, max: number) => (typeof x === 'string' ? x.replace(/\s+/g, ' ').trim().slice(0, max) : '')
const pairs = (x: unknown) => (x && typeof x === 'object' && !Array.isArray(x) ? Object.entries(x as Record<string, unknown>).slice(0, 200) : []).filter(([k]) => k.length <= 300 && !['__proto__', 'constructor', 'prototype'].includes(k))

export function cleanChoice(part: PartKey, x: unknown): Choices[PartKey] | null {
  if (!x || typeof x !== 'object') return null
  const v = x as Record<string, unknown>
  if (part === 'cookies') return { tools: Object.fromEntries(pairs(v.tools).filter((e): e is [string, 'allow' | 'remove'] => e[1] === 'allow' || e[1] === 'remove')) }
  if (part === 'forms') return { items: Object.fromEntries(pairs(v.items).flatMap(([k, c]): [string, FormChoice][] => { const y = c as { do?: unknown; who?: unknown } | null; const name = text((c as { name?: unknown } | null)?.name, 80); return y?.do === 'hidden' ? [[k, { do: 'hidden' }]] : y?.do === 'self' ? [[k, { do: 'self', who: text(y.who, 36), ...(name ? { name } : {}) }]] : y?.do === 'team' ? [[k, { do: 'team', who: text(y.who, 36) }]] : [] })) }
  if (part === 'google') return {
    items: Object.fromEntries(pairs(v.items).filter(([k, c]) => ['event', 'org', 'titles', 'old'].includes(k) && (c === 'use' || c === 'later'))), titles: Object.fromEntries(pairs(v.titles).map(([k, t]) => [k, text(t, 120)])), old: Object.fromEntries(pairs(v.old).map(([k, t]) => [k, text(t, 300)])),
  } as Choices['google']
  if (part === 'ads') return typeof v.use === 'boolean' ? { use: v.use, prefix: text(v.prefix, 40).toUpperCase() } : null
  return typeof v.alerts === 'boolean' ? { alerts: v.alerts } : null
}
