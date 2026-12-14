'use client'

import { use, useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import PageHeader from '@/app/components/PageHeader'
import { Toast } from '@/app/components/ui'
import { api, box, smallBtn } from '../../settings/ui'
import { StatusChip, fmtMoney, fmtDate, type Req } from '../../requests/shared'
import PayForm from '../PayForm'

type Item = Req & {
  documents: { id: string; kind: string; file_name: string }[]
  payment: { amount_paid: number; currency: string; paid_date: string; bank_reference: string | null; payer: string; outside_run: boolean } | null
}
type Detail = {
  run: { id: string; run_date: string; status: string }; cutoff: string; can_act: boolean; items: Item[]
  totals: { currency: string; waiting: number; paid: number; usd: number | null }[]; next_up: Req[]
}

/* One payment run: grouped by currency and office, with totals, mark-paid, carry forward and close. */
export default function RunPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params)
  const [d, setD] = useState<Detail | null>(null)
  const [err, setErr] = useState('')
  const [offices, setOffices] = useState<Record<string, string>>({})
  const [paying, setPaying] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [toast, setToast] = useState<{ message: string; type: 'success' | 'error' } | null>(null)
  const load = useCallback(async () => { const r = await api(`/api/finance/runs/${id}`); if (r.ok) setD(r.data); else setErr(r.error || 'Could not load') }, [id])
  // eslint-disable-next-line react-hooks/set-state-in-effect -- fetch on load
  useEffect(() => { load(); api('/api/finance/offices').then(r => { if (r.ok) setOffices(Object.fromEntries(r.data.map((o: { code: string; name: string }) => [o.code, o.name]))) }) }, [load])
  const say = (message: string, type: 'success' | 'error' = 'error') => setToast({ message, type })

  async function post(body: object, ok: (x: Record<string, number>) => string) {
    setBusy(true)
    const r = await api(`/api/finance/runs/${id}`, 'POST', body)
    say(r.ok ? ok(r.data) : r.error || 'Failed', r.ok ? 'success' : 'error')
    await load(); setBusy(false)
  }
  const close = () => { if (window.confirm('Close this run? Anything not paid yet is carried forward to the next run.')) post({ action: 'close' }, x => `Run closed. ${x.paid} paid, ${x.carried} carried forward.`) }

  if (err) return <div style={{ padding: 24 }}>{err === 'Not found' ? 'This run does not exist.' : err} <Link href="/finance/runs">Back</Link></div>
  if (!d) return <div style={{ padding: 24, color: 'var(--ink3)' }}>Loading…</div>
  const open = d.run.status === 'open'
  const groups = new Map<string, Item[]>()
  for (const i of d.items) { const k = `${i.currency} · ${i.finance_office ? offices[i.finance_office] ?? i.finance_office : 'No office'}`; groups.set(k, [...(groups.get(k) ?? []), i]) }

  return (
    <div style={{ minHeight: '100vh', background: 'var(--surface)', fontFamily: 'var(--font-manrope), sans-serif' }}>
      <PageHeader eyebrow="Finance Portal" title={`Payment run — Wednesday ${fmtDate(d.run.run_date)}`} />
      <div style={{ maxWidth: 1000, margin: '0 auto', padding: 24 }}>
        <div style={{ marginBottom: 10 }}><Link href="/finance/runs" style={{ color: 'var(--ink3)', fontSize: 13 }}>← All runs</Link></div>
        <div style={{ ...box, display: 'flex', gap: 14, alignItems: 'center', flexWrap: 'wrap' }}>
          <div style={{ flex: 1, minWidth: 260 }}>
            <strong>{open ? 'Open' : 'Closed'}</strong>
            <div style={{ fontSize: 12, color: 'var(--ink3)' }}>Cut-off: {new Date(d.cutoff).toLocaleString('en-GB', { timeZone: 'Asia/Dubai', weekday: 'long', hour: '2-digit', minute: '2-digit' })} Dubai time</div>
            {d.totals.map(t => <div key={t.currency} style={{ fontSize: 13, marginTop: 4 }}><strong>{t.currency}</strong>: {fmtMoney(t.waiting, t.currency)} to pay · {fmtMoney(t.paid, t.currency)} paid{t.currency !== 'USD' && t.usd !== null ? ` · ≈ ${fmtMoney(t.usd, 'USD')} total` : ''}</div>)}
          </div>
          {open && d.can_act && <><button disabled={busy} onClick={() => post({ action: 'sync' }, x => (x.added ? `${x.added} added to the run.` : 'Nothing new to add.'))} style={smallBtn}>Add newly approved</button><button disabled={busy} onClick={close} className="tbtn tbtn-teal">Close run</button></>}
        </div>

        {d.items.length === 0 && <div style={{ border: '1px dashed var(--border)', borderRadius: 10, padding: 24, textAlign: 'center', color: 'var(--ink3)' }}>No items in this run.</div>}
        {[...groups.entries()].map(([k, items]) => (
          <div key={k}>
            <div style={{ fontWeight: 800, fontSize: 13, margin: '16px 0 6px', color: 'var(--ink2)' }}>{k}</div>
            {items.map(r => (
              <div key={r.id} style={box}>
                <div style={{ display: 'flex', gap: 12, alignItems: 'flex-start' }}>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
                      <Link href={`/finance/requests/${r.id}`} style={{ color: 'var(--ink3)', fontWeight: 800, textDecoration: 'none' }}>{r.ref}</Link>
                      <StatusChip status={r.status} label={r.status_label} />
                      {r.urgent && <span style={{ color: 'var(--red)', fontWeight: 800, fontSize: 12 }}>⚡ URGENT</span>}
                    </div>
                    <div style={{ fontWeight: 700, margin: '6px 0 2px' }}>{r.description}</div>
                    <div style={{ color: 'var(--ink3)', fontSize: 12 }}>{r.vendor_name ?? r.payee_name} · {r.type_name} · due {fmtDate(r.due_date)}</div>
                    {r.payment && <div style={{ marginTop: 6, fontSize: 12, color: 'var(--ink2)' }}>Paid {fmtMoney(r.payment.amount_paid, r.payment.currency)} on {fmtDate(r.payment.paid_date)} by {r.payment.payer}{r.payment.bank_reference ? ` · ref ${r.payment.bank_reference}` : ''}{r.payment.outside_run ? ' · outside the run' : ''}</div>}
                  </div>
                  <div style={{ textAlign: 'right' }}>
                    <div style={{ fontWeight: 800, fontSize: 16 }}>{fmtMoney(r.amount, r.currency)}</div>
                    {r.currency !== 'USD' && <div style={{ color: 'var(--ink3)', fontSize: 12 }}>{r.amount_usd !== null ? `≈ ${fmtMoney(r.amount_usd, 'USD')}` : 'no rate set yet'}</div>}
                  </div>
                </div>
                {r.status === 'in_run' && open && d.can_act && (
                  <>
                    <div style={{ marginTop: 8, fontSize: 12 }}>{r.documents.map(x => <a key={x.id} href={`/api/finance/documents/${x.id}`} style={{ color: 'var(--info)', marginRight: 12 }}>{x.file_name}</a>)}</div>
                    <div style={{ display: 'flex', gap: 8, marginTop: 8 }}>
                      <button onClick={() => setPaying(paying === r.id ? null : r.id)} style={smallBtn}>{paying === r.id ? 'Hide' : 'Mark paid…'}</button>
                      <button disabled={busy} onClick={() => post({ action: 'carry_forward', request_id: r.id }, () => 'Carried forward to the next run.')} style={smallBtn}>Carry forward</button>
                    </div>
                    {paying === r.id && <PayForm id={r.id} amount={Number(r.amount)} currency={r.currency} onDone={m => { say(m, 'success'); setPaying(null); load() }} onError={m => say(m)} />}
                  </>
                )}
              </div>
            ))}
          </div>
        ))}

        {open && d.next_up.length > 0 && (
          <>
            <div style={{ fontWeight: 800, fontSize: 13, margin: '22px 0 6px', color: 'var(--ink2)' }}>Approved, waiting for the next run ({d.next_up.length})</div>
            {d.next_up.map(r => (
              <Link key={r.id} href={`/finance/requests/${r.id}`} style={{ ...box, display: 'flex', gap: 12, textDecoration: 'none', color: 'var(--ink)', fontSize: 13 }}>
                <span style={{ color: 'var(--ink3)', fontWeight: 700 }}>{r.ref}</span><span style={{ flex: 1 }}>{r.urgent ? '⚡ ' : ''}{r.description}</span><span>{fmtMoney(r.amount, r.currency)}</span>
              </Link>
            ))}
          </>
        )}
      </div>
      {toast && <Toast message={toast.message} type={toast.type} onClose={() => setToast(null)} />}
    </div>
  )
}
