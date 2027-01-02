import { Badge, Card } from '@/app/components/ui'
import { STATE, leftText, stateOf, type Expiry } from '@/app/lib/registry/keys-view'
import { niceDate } from '@/app/components/websites/Attention'

export const WRAP: React.CSSProperties = { padding: 24, maxWidth: 1100 }
export const GRID: React.CSSProperties = { display: 'grid', gap: 12, marginTop: 16 }

/** When a key expires. known = false: the dates could not be read, which is not the same as "no date". */
export function Expires({ e, now, known, fixed }: { e: Expiry | undefined; now: Date; known: boolean; fixed?: boolean }) {
  if (!known) return <span style={{ color: 'var(--ink3)' }}>–</span>
  const s = stateOf(e, now)
  if (fixed && s === 'none') return <span style={{ color: 'var(--ink3)' }}>Not needed</span>
  return <span style={{ display: 'inline-flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>{e?.expiresOn && <span style={{ whiteSpace: 'nowrap' }}>{niceDate(e.expiresOn)}</span>}<Badge color={STATE[s].color}>{e?.expiresOn ? leftText(e.expiresOn, now) : STATE[s].label}</Badge></span>
}
export function NotRead({ owner }: { owner: boolean }) {
  if (!owner) return <Card padded><div role="status" style={{ fontSize: 13.5, lineHeight: 1.6 }}>Only the Super Admin sees the expiry dates and can renew keys. Everything else is shown here.</div></Card>
  return <Card padded color="amber"><div role="alert" style={{ fontSize: 13.5, lineHeight: 1.6 }}>Some of the recorded dates could not be read just now, so they are left out here. Reload the page in a minute. The list of keys itself is complete.</div></Card>
}
export const Code = ({ children }: { children: React.ReactNode }) => <code style={{ fontSize: 12, padding: '2px 8px', borderRadius: 6, background: 'var(--card-hi)', border: '1px solid var(--border)', color: 'var(--ink2)', wordBreak: 'break-all' }}>{children}</code>
export function Fact({ name, children, first }: { name: string; children: React.ReactNode; first?: boolean }) {
  return <div style={{ display: 'flex', flexWrap: 'wrap', gap: '2px 16px', padding: '10px 0', borderTop: first ? 'none' : '1px solid var(--border-light)', fontSize: 13.5, lineHeight: 1.6 }}><div style={{ flex: '0 0 150px', fontWeight: 700, color: 'var(--ink)' }}>{name}</div><div style={{ flex: '1 1 260px', minWidth: 0, color: 'var(--ink2)' }}>{children}</div></div>
}
/** 'confirm' in the registry means: nobody has checked this yet. */
export const say = (x: string) => (/^confirm\b/.test(x) ? <span style={{ color: 'var(--amber)' }}>{x.replace(/^confirm\b/, 'Not confirmed yet')}</span> : x)
