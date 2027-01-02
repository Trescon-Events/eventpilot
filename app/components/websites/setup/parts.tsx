'use client'
import { Badge, Card } from '@/app/components/ui'
import { dim } from '../Attention'

/* Small building blocks of the guided setup. */
export const Title = ({ children, sub }: { children: React.ReactNode; sub?: React.ReactNode }) => <div><h2 tabIndex={-1} data-step-title style={{ margin: 0, fontSize: 22, fontWeight: 800, outline: 'none' }}>{children}</h2>{sub && <p style={{ ...dim, fontSize: 14, color: 'var(--ink2)', margin: '6px 0 0', maxWidth: 720 }}>{sub}</p>}</div>
export function Line({ name, children, state, first, wide }: { name: React.ReactNode; children?: React.ReactNode; state?: React.ReactNode; first?: boolean; wide?: boolean }) {
  return (
    <div style={{ display: 'flex', flexWrap: 'wrap', gap: '4px 14px', alignItems: 'center', padding: '10px 0', borderTop: first ? 'none' : '1px solid var(--border-light)', fontSize: 14 }}>
      <div style={{ flex: wide ? '2 1 300px' : '0 1 210px', fontWeight: 700 }}>{name}</div><div style={{ flex: wide ? '1 1 180px' : '1 1 260px', color: 'var(--ink2)', lineHeight: 1.55, overflowWrap: 'anywhere', minWidth: 0 }}>{children}</div>{state && <div style={{ flex: '0 0 auto' }}>{state}</div>}
    </div>)
}
export const Head = ({ title, state }: { title: string; state?: React.ReactNode }) => <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap', marginBottom: 6 }}><h3 style={{ margin: 0, fontWeight: 800, fontSize: 16, flex: '1 1 240px' }}>{title}</h3>{state}</div>
export const Dim = ({ children, role }: { children: React.ReactNode; role?: string }) => <p role={role} style={{ ...dim, color: 'var(--ink2)', margin: '4px 0 0' }}>{children}</p>
/** One of a few answers. The chosen one is marked for the eye and for a screen reader. */
export function Choice({ on, children, onClick, disabled, suggested }: { on: boolean; children: React.ReactNode; onClick: () => void; disabled?: boolean; suggested?: boolean }) {
  return <button type="button" aria-pressed={on} disabled={disabled} onClick={onClick} className={`tbtn tbtn-${on ? 'teal' : 'ghost'}`} style={{ minHeight: 40, whiteSpace: 'normal', textAlign: 'left', lineHeight: 1.3, flexShrink: 1, ...(on ? { borderColor: 'var(--teal-mid)', color: 'var(--ink)' } : {}) }}>{on ? '✓ ' : ''}{children}{suggested && !on ? ' (suggested)' : ''}</button>
}
export const Row = ({ children }: { children: React.ReactNode }) => <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'center', marginTop: 10 }}>{children}</div>
export const Link2 = ({ href, children }: { href: string; children: React.ReactNode }) => <a href={href} target="_blank" rel="noopener noreferrer" style={{ color: 'var(--teal-mid)' }}>{children}</a>
/** While EventPilot reads the website, or when that did not work. */
export function Reading({ what, error, again }: { what: string; error?: string; again: () => void }) {
  return <Card padded color={error ? 'amber' : 'default'}>{error
    ? <div role="alert"><Head title="This could not be read" state={<Badge color="amber">Try again</Badge>} /><Dim>{error}</Dim><Row><button type="button" className="tbtn tbtn-teal" onClick={again}>Look again</button></Row></div>
    : <div role="status" style={{ display: 'flex', gap: 12, alignItems: 'center' }}><span aria-hidden className="animate-spin" style={{ width: 18, height: 18, borderRadius: 9, border: '2px solid var(--border)', borderTopColor: 'var(--teal-mid)', flexShrink: 0 }} /><span style={{ fontSize: 14 }}>{what}</span></div>}</Card>
}
export const day = (iso: string | null | undefined, year = true) => (iso ? new Date(`${iso.slice(0, 10)}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', ...(year ? { year: 'numeric' } : {}), timeZone: 'UTC' }) : '')
export const days = (a: string | null, b: string | null) => (!a ? '' : !b || a === b ? day(a) : a.slice(0, 7) === b.slice(0, 7) ? `${Number(a.slice(8, 10))} to ${day(b)}` : `${day(a, a.slice(0, 4) !== b.slice(0, 4))} to ${day(b)}`)
export const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`
