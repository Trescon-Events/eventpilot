'use client'
import { useEffect, useMemo, useState } from 'react'
import { Card, Button, Badge } from '@/app/components/ui'
import GuardedText from './GuardedText'

/* Featured links: the lists of links shown in the site's menu and footer. The team picks from the site's CURRENT pages (the list is read from the live site, so new pages appear
   and deleted ones disappear on their own), gives each a name, and orders them. A list whose links cannot be read from the website is locked, because a saved list replaces all of them. A slot left alone keeps the site's own list. Saving/approval/versions are the SEO editor's. */

export type Item = { path?: string; url?: string; label: string }
type Slot = { id: string; label: string; where: string; max: number; now: Item[]; why: string | null }
type SitePage = { path: string; title: string; description: string }
type Health = Record<string, { status: 'ok' | 'missing' | 'moved' | 'external' | 'unknown'; to?: string }>
type Props = { eventId: string; value: Record<string, Item[]>; onChange: (slot: string, items: Item[]) => void; pages: SitePage[] | null; canApprove: boolean }

const inp: React.CSSProperties = { width: '100%', padding: '8px 10px', borderRadius: '8px', border: '1px solid var(--line, #2a3a44)', background: 'transparent', color: 'inherit', fontSize: '13px' }
const keyOf = (i: Item) => i.path ?? i.url ?? ''
const nameFromTitle = (t: string) => (t.split(/\s[|–—-]\s/)[0] || t).trim().slice(0, 40)

function SlotEditor({ eventId, slot, items, onChange, pages }: { eventId: string; slot: Slot; items: Item[] | undefined; onChange: (items: Item[]) => void; pages: SitePage[] | null }) {
  const [q, setQ] = useState('')
  const [extUrl, setExtUrl] = useState('')
  const [extLabel, setExtLabel] = useState('')
  const [health, setHealth] = useState<Health>({})
  const custom = items !== undefined && items.length > 0
  const list = useMemo(() => items ?? [], [items])
  const sig = list.map(keyOf).join('|')

  useEffect(() => {
    if (!sig) return
    let live = true
    const t = setTimeout(() => {
      fetch('/api/events/website-admin/featured', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ event_id: eventId, items: sig.split('|').map(k => k.startsWith('/') ? { path: k, label: 'x' } : { url: k, label: 'x' }) }) })
        .then(r => r.json()).then(d => { if (live && d.status) setHealth(d.status) }).catch(() => {})
    }, 500)
    return () => { live = false; clearTimeout(t) }
  }, [sig, eventId])

  const inList = useMemo(() => new Set(list.map(keyOf)), [list])
  const results = useMemo(() => {
    const f = q.trim().toLowerCase()
    return (pages ?? []).filter(p => !inList.has(p.path) && !(custom ? false : slot.now.some(c => c.path === p.path)) && (!f || p.path.includes(f) || p.title.toLowerCase().includes(f))).slice(0, 8)
  }, [pages, q, inList, custom, slot.now])
  const set = (next: Item[]) => onChange(next)
  const move = (i: number, d: number) => { const n = [...list]; const j = i + d; if (j < 0 || j >= n.length) return; [n[i], n[j]] = [n[j], n[i]]; set(n) }
  // The first change to a list that is still the site's own starts from the links the site shows now, so adding one never silently drops the others.
  const base = custom ? list : slot.now.slice(0, slot.max)
  const full = base.length >= slot.max

  if (slot.why) return (
    <Card padded>
      <div style={{ display: 'flex', gap: '10px', alignItems: 'center', flexWrap: 'wrap' }}><div style={{ fontWeight: 700 }}>{slot.label}</div><Badge color="amber">can&apos;t be changed now</Badge></div>
      <div style={{ fontSize: '13px', color: 'var(--ink2)', marginTop: '6px', lineHeight: 1.6, overflowWrap: 'anywhere' }}>EventPilot could not read which links the website shows here today: {slot.why}. A saved list replaces every link there, so this list is locked until EventPilot can read all of them. The website stays as it is. Reload the page to try again. If it stays like this, the menu or footer of the website was rebuilt, and its list has to be connected to EventPilot again in the code.</div>
      {custom && <div style={{ marginTop: '8px' }}><Button variant="ghost" onClick={() => onChange([])}>Go back to the site&apos;s own list</Button></div>}
    </Card>)
  return (
    <Card padded>
      <div style={{ display: 'flex', gap: '10px', alignItems: 'center', flexWrap: 'wrap' }}>
        <div style={{ fontWeight: 700 }}>{slot.label}</div>
        {custom ? <Badge color="teal">customised · {list.length}/{slot.max}</Badge> : <Badge color="grey">site&apos;s own list</Badge>}
      </div>
      <div style={{ fontSize: '12px', color: 'var(--ink3)', margin: '4px 0 8px' }}>{slot.where}{!custom && slot.now.length > 0 ? ` Now showing: ${slot.now.map(c => c.label).join(', ')}.` : ''}</div>

      {list.map((it, i) => {
        const h = health[keyOf(it)]
        const stale = it.path && pages && pages.length > 0 && !pages.some(p => p.path === it.path)
        return (
          <div key={keyOf(it)} style={{ display: 'grid', gridTemplateColumns: 'minmax(180px, 1fr) minmax(160px, 1fr) auto', gap: '8px', alignItems: 'start', padding: '6px 0', borderTop: '1px solid var(--line, #2a3a44)' }}>
            <GuardedText eventId={eventId} kind="page_title" path={it.path ?? '/'} current="" value={it.label} onChange={v => set(list.map((x, j) => j === i ? { ...x, label: v } : x))} limit={40} suggest={false} hint="in the menu" placeholder="Link name" />
            <div style={{ fontSize: '12px', display: 'grid', gap: '4px', paddingTop: '8px' }}>
              <span style={{ wordBreak: 'break-all' }}>{it.path ?? it.url}</span>
              <span>
                {h?.status === 'missing' && <Badge color="red">page deleted</Badge>}
                {h?.status === 'moved' && <Badge color="amber">moved to {h.to}</Badge>}
                {h?.status === 'external' && <Badge color="grey">outside link · opens in a new tab</Badge>}
                {h?.status === 'ok' && <Badge color="teal">page found</Badge>}
                {h?.status === 'unknown' && <Badge color="grey">could not check</Badge>}
                {stale && h?.status !== 'missing' && <Badge color="amber">not in the site&apos;s page list</Badge>}
              </span>
            </div>
            <div style={{ display: 'flex', gap: '4px', paddingTop: '4px' }}>
              <Button variant="ghost" onClick={() => move(i, -1)} disabled={i === 0}>↑</Button>
              <Button variant="ghost" onClick={() => move(i, 1)} disabled={i === list.length - 1}>↓</Button>
              <Button variant="ghost" onClick={() => set(list.filter((_, j) => j !== i))}>Remove</Button>
            </div>
          </div>)
      })}

      {!full && (
        <div style={{ borderTop: '1px solid var(--line, #2a3a44)', paddingTop: '8px', display: 'grid', gap: '6px' }}>
          <input style={inp} placeholder="Add a page of the site: type its name or address…" value={q} onChange={e => setQ(e.target.value)} />
          {pages === null && <div style={{ fontSize: '12px', color: 'var(--ink3)' }}>Reading the site&apos;s pages…</div>}
          {results.map(p => (
            <div key={p.path} style={{ display: 'flex', gap: '8px', alignItems: 'center', fontSize: '13px' }}>
              <Button variant="ghost" onClick={() => { set([...base, { path: p.path, label: nameFromTitle(p.title) || p.path }]); setQ('') }}>Add</Button>
              <span>{p.title || p.path}</span><span style={{ color: 'var(--ink3)', fontSize: '12px' }}>{p.path}</span>
            </div>))}
          {pages !== null && q && results.length === 0 && <div style={{ fontSize: '12px', color: 'var(--ink3)' }}>No page matches. New pages show up here as soon as they are on the site.</div>}
          <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
            <input style={{ ...inp, flex: 2, minWidth: '200px' }} placeholder="…or an outside link (https://…)" value={extUrl} onChange={e => setExtUrl(e.target.value)} />
            <input style={{ ...inp, flex: 1, minWidth: '120px' }} placeholder="Name" value={extLabel} onChange={e => setExtLabel(e.target.value)} maxLength={40} />
            <Button variant="ghost" disabled={!/^https:\/\/\S+$/.test(extUrl.trim()) || extLabel.trim().length < 2 || inList.has(extUrl.trim()) || base.some(b => keyOf(b) === extUrl.trim())} onClick={() => { set([...base, { url: extUrl.trim(), label: extLabel.trim() }]); setExtUrl(''); setExtLabel('') }}>Add outside link</Button>
          </div>
        </div>)}
      {full && <div style={{ fontSize: '12px', color: 'var(--ink3)' }}>This list is full ({slot.max}). Remove one to add another.</div>}

      <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', marginTop: '8px' }}>
        {slot.now.length > 0 && <Button variant="ghost" onClick={() => set(slot.now.slice(0, slot.max))}>Start from what the site shows now</Button>}
        {custom && <Button variant="ghost" onClick={() => onChange([])}>Go back to the site&apos;s own list</Button>}
      </div>
    </Card>
  )
}

export default function FeaturedLinks({ eventId, value, onChange, pages, canApprove }: Props) {
  const [slots, setSlots] = useState<Slot[] | null>(null)
  const [err, setErr] = useState(false)
  useEffect(() => {
    let live = true
    fetch(`/api/events/website-admin/featured?event_id=${eventId}`).then(r => r.json()).then(d => { if (!live) return; if (!d.slots) return setErr(true); setSlots(d.slots.map((x: { current: Item[] }) => ({ ...x, now: x.current }))) }).catch(() => { if (live) setErr(true) })
    return () => { live = false }
  }, [eventId])

  if (slots && !slots.length) return null      // this website has no such lists
  return (
    <div style={{ display: 'grid', gap: '12px' }}>
      <Card padded>
        <div style={{ fontWeight: 700 }}>Featured links</div>
        <div style={{ fontSize: '13px', color: 'var(--ink3)', marginTop: '4px', lineHeight: 1.6 }}>
          Choose which pages the site&apos;s menu and footer point to. The pages you can pick are read from the live site, so a new page appears here once it is on the site, and a page that is deleted is flagged and can&apos;t be added. Google uses these links, and the names you give them, to decide the quick links it shows under your site in search results. {canApprove ? 'You see every link that is added or removed before a list goes live.' : 'A change to these lists goes to an approver first.'}
        </div>
      </Card>
      {slots === null ? <Card padded>{err ? 'The link lists could not be loaded. Reload the page to try again.' : 'Reading the links from the website…'}</Card> : slots.map(s => (
        <SlotEditor key={s.id} eventId={eventId} slot={s} items={value[s.id]} pages={pages} onChange={items => onChange(s.id, items)} />))}
    </div>
  )
}
