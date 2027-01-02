'use client'
import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react'
import { usePathname } from 'next/navigation'
import { Archive, BookOpen, CreditCard, KeyRound, LayoutDashboard, List } from 'lucide-react'
import ModuleSidebar, { type SidebarGroup } from '@/app/components/ModuleSidebar'
import { useNarrow } from '@/app/components/marketing/MarketingShell'
import { Toast } from '@/app/components/ui'
import { KEYS_COLOR } from '@/app/lib/registry/modules'
import { CREDENTIALS, type Credential } from '@/app/lib/registry/credentials'
import { usedBy } from '@/app/lib/registry/credential-usage'
import { SUBSCRIPTIONS } from '@/app/lib/registry/subscriptions'
import { KEYS_ROOT as ROOT, stateOf, type Expiry, type Rotation } from '@/app/lib/registry/keys-view'
import RenewWizard from '@/app/admin/settings/keys/RenewWizard'

/* Keys & Credentials in the style of Domains and Email Senders: one left panel, short pages. The recorded dates are read once here and shared by all its pages, and so is the Renew window.
   dates / rotations = null: not read yet, or could not be read (failed says which). Nothing is shown as "no date" then. */
type Stored = { stored: boolean; updatedAt: string | null; hasPrevious: boolean; railwaySet: boolean }
type Keys = { now: Date; loading: boolean; failed: boolean; dates: Record<string, Expiry> | null; usage: Record<string, string[]>; rotations: Record<string, Rotation> | null; stored: Record<string, Stored>; renew: (c: Credential) => void; setDate: (c: Credential) => void; owner: boolean }
/** Which modules use a key is part of the code, so it is known at once. */
const usage = Object.fromEntries(CREDENTIALS.map(c => [c.id, usedBy(c.id)]))
const Ctx = createContext<Keys | null>(null)
export function useKeys(): Keys { const k = useContext(Ctx); if (!k) throw new Error('useKeys outside KeysShell'); return k }
const ic = (I: React.ComponentType<{ size?: number }>) => <I size={16} />
const read = async (url: string) => { const r = await fetch(url); if (!r.ok) throw new Error(String(r.status)); return r.json() }

export default function KeysShell({ children }: { children: React.ReactNode }) {
  const path = usePathname(), narrow = useNarrow(), [now] = useState(() => new Date())
  const [menu, setMenu] = useState(false), [last, setLast] = useState(path)
  const [wizard, setWizard] = useState<{ c: Credential; startAt: number } | null>(null), [msg, setMsg] = useState('')
  // Also with the Back button: the Renew window belongs to the page it was opened on, and a typed key must not stay behind it.
  if (path !== last) { setLast(path); setMenu(false); setWizard(null) }
  const [owner, setOwner] = useState(true), [loading, setLoading] = useState(true), [failed, setFailed] = useState(false)
  const [dates, setDates] = useState<Record<string, Expiry> | null>(null), [rotations, setRotations] = useState<Record<string, Rotation> | null>(null), [stored, setStored] = useState<Record<string, Stored>>({})

  const loadStored = useCallback(() => read('/api/admin/credentials/key').then(d => setStored(d.status ?? {})).catch(() => {}), [])
  useEffect(() => {
    void loadStored()
    const a = read('/api/admin/credentials/expiry').catch(e => { if (e instanceof Error && e.message === '403') setOwner(false); throw e }).then(d => { if (d.available === false) throw new Error('no dates'); setDates(d.dates ?? {}) })
    const b = read('/api/admin/credentials').then(d => { if (d.historyAvailable === false) throw new Error('no history'); setRotations(d.rotations ?? {}) })
    void Promise.allSettled([a, b]).then(r => { setFailed(r.some(x => x.status === 'rejected')); setLoading(false) })
  }, [loadStored])

  const keys = useMemo<Keys>(() => ({ now, loading, failed, dates, usage, rotations, stored, renew: c => setWizard({ c, startAt: 0 }), setDate: c => setWizard({ c, startAt: 2 }), owner }), [owner, now, loading, failed, dates, rotations, stored])
  const due = dates ? CREDENTIALS.filter(c => ['expired', 'urgent', 'soon'].includes(stateOf(dates[c.id], now))).length : 0, check = SUBSCRIPTIONS.filter(s => s.status === 'check').length
  const groups: SidebarGroup[] = [
    { label: 'Keys', items: [{ label: 'Overview', href: ROOT, icon: ic(LayoutDashboard), count: due || undefined }, { label: 'All keys', href: `${ROOT}/all`, icon: ic(List), count: CREDENTIALS.length }] },
    { label: 'Payments', items: [{ label: 'Paid subscriptions', href: `${ROOT}/subscriptions`, icon: ic(CreditCard), count: check || undefined }] },
    { label: 'Help', items: [{ label: 'How to renew a key', href: `${ROOT}/guide`, icon: ic(BookOpen) }, { label: 'Retired names', href: `${ROOT}/retired`, icon: ic(Archive) }] },
  ]
  const sidebar = <ModuleSidebar moduleLabel="Keys & Credentials" moduleIcon={<KeyRound size={17} />} moduleColor={KEYS_COLOR} groups={groups} />
  return (
    <Ctx.Provider value={keys}>
      <div style={narrow ? undefined : { display: 'flex', minHeight: '100vh' }}>
        {narrow && <button onClick={() => setMenu(m => !m)} aria-expanded={menu} style={{ width: '100%', textAlign: 'left', padding: '12px 16px', border: 0, borderBottom: '1px solid var(--border-light)', background: 'var(--sidebar-bg)', color: 'var(--ink)', fontWeight: 700, fontSize: 14, cursor: 'pointer' }}>{menu ? '✕ Close menu' : '☰ Keys & Credentials menu'}</button>}
        {(!narrow || menu) && <div style={{ display: 'flex' }}>{sidebar}</div>}
        <div style={{ flex: 1, minWidth: 0 }}>{children}</div>
      </div>
      {wizard && <RenewWizard key={`${wizard.c.id}${wizard.startAt}`} c={wizard.c} startAt={wizard.startAt} expiresOn={dates?.[wizard.c.id]?.expiresOn ?? null} onClose={() => { setWizard(null); void loadStored() }}
        onDone={r => {
          const id = wizard.c.id, whole = wizard.startAt === 0
          setDates(d => ({ ...d, [id]: { expiresOn: r.expiresOn, source: r.never ? 'never' : d?.[id]?.source === 'auto' ? 'auto' : 'manual', checkedAt: null } }))
          if (whole) setRotations(x => ({ ...x, [id]: { at: new Date().toISOString(), by: 'you', note: null } }))
          void loadStored(); setMsg(whole ? `${wizard.c.platform}: renewed.` : 'Expiry date saved.'); setWizard(null)
        }} />}
      {msg && <Toast message={msg} type="success" onClose={() => setMsg('')} />}
    </Ctx.Provider>)
}
