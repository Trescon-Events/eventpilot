import Link from 'next/link'
import { Badge, Card, StatCard } from '@/app/components/ui'

/* The two blocks every overview in EventPilot's newer modules starts with (Domains, Email Senders, Websites): what needs a person, then the numbers. */
export type AttentionItem = { key: string; tone: 'red' | 'amber' | 'teal'; title: string; detail: string; href: string; cta: string }
const WORD = { red: 'Urgent', amber: 'To do', teal: 'FYI' } as const

export function Attention({ items, clear }: { items: AttentionItem[]; clear: string }) {
  return (
    <Card padded color={items.some(i => i.tone === 'red') ? 'red' : undefined}>
      <div style={{ fontWeight: 800, fontSize: 15, marginBottom: 8 }}>Needs attention</div>
      {items.length === 0 ? <div style={{ fontSize: 14 }}>{clear}</div> : items.map((i, n) => (
        <div key={i.key} style={{ display: 'flex', gap: '6px 12px', flexWrap: 'wrap', alignItems: 'center', padding: '9px 0', borderTop: n ? '1px solid var(--border-light)' : 'none' }}>
          <Badge color={i.tone}>{WORD[i.tone]}</Badge>
          <div style={{ flex: '1 1 200px', minWidth: 0 }}><div style={{ fontWeight: 700, fontSize: 14 }}>{i.title}</div><div style={{ fontSize: 12.5, color: 'var(--ink3)' }}>{i.detail}</div></div>
          <Link href={i.href} style={{ color: 'var(--teal)', fontWeight: 700, fontSize: 13, whiteSpace: 'nowrap' }}>{i.cta} →</Link>
        </div>))}
    </Card>)
}
export function Stats({ items }: { items: { value: React.ReactNode; label: string; color: 'teal' | 'indigo' | 'amber' | 'purple' | 'lime' | 'red' }[] }) {
  return <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 12 }}>{items.map(i => <StatCard key={i.label} color={i.color}><div style={{ padding: '12px 16px' }}><div style={{ fontSize: 26, fontWeight: 800 }}>{i.value}</div><div style={{ fontSize: 13, color: 'var(--ink3)' }}>{i.label}</div></div></StatCard>)}</div>
}
export function CardHead({ title, href, cta }: { title: string; href?: string; cta?: string }) {
  return <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 6 }}><div style={{ fontWeight: 800, fontSize: 15, flex: 1 }}>{title}</div>{href && <Link href={href} style={{ color: 'var(--teal)', fontWeight: 700, fontSize: 13 }}>{cta} →</Link>}</div>
}
export function Tiles({ items }: { items: { title: string; text: string; href: string }[] }) {
  return <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(240px, 100%), 1fr))', gap: 12 }}>{items.map(t => <Link key={t.href} href={t.href} style={{ textDecoration: 'none' }}><Card padded><div style={{ fontWeight: 800, color: 'var(--ink)' }}>{t.title} →</div><div style={{ fontSize: 12.5, color: 'var(--ink3)', marginTop: 3 }}>{t.text}</div></Card></Link>)}</div>
}
export const row = (n: number): React.CSSProperties => ({ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap', padding: '9px 0', borderTop: n ? '1px solid var(--border-light)' : 'none', fontSize: 13.5 })
export const dim: React.CSSProperties = { fontSize: 13, color: 'var(--ink3)', lineHeight: 1.6 }
export const niceDate = (d: string | null) => (d ? new Date(`${d.slice(0, 10)}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }) : 'no date yet')
