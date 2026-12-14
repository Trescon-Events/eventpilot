'use client'

import { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import PageHeader from '@/app/components/PageHeader'
import { Toast } from '@/app/components/ui'
import { api, box, smallBtn } from '../settings/ui'
import { fmtDate } from '../requests/shared'

type Run = { id: string; run_date: string; status: string; closed_at: string | null; waiting: number; paid: number }

/* Payment runs: this Wednesday's run and past ones. */
export default function RunsPage() {
  const router = useRouter()
  const [d, setD] = useState<{ runs: Run[]; next_run_date: string; next_cutoff: string; can_act: boolean } | null>(null)
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  const [toast, setToast] = useState<{ message: string; type: 'success' | 'error' } | null>(null)
  const load = useCallback(async () => { const r = await api('/api/finance/runs'); if (r.ok) setD(r.data); else setErr(r.error || 'Could not load') }, [])
  // eslint-disable-next-line react-hooks/set-state-in-effect -- fetch on load
  useEffect(() => { load() }, [load])

  async function open() {
    setBusy(true)
    const r = await api('/api/finance/runs', 'POST')
    setBusy(false)
    if (!r.ok) return setToast({ message: r.error || 'Could not open the run', type: 'error' })
    router.push(`/finance/runs/${r.data.id}`)
  }
  return (
    <div style={{ minHeight: '100vh', background: 'var(--surface)', fontFamily: 'var(--font-manrope), sans-serif' }}>
      <PageHeader eyebrow="Finance Portal" title="Payment runs" />
      <div style={{ maxWidth: 900, margin: '0 auto', padding: 24 }}>
        {err && <div style={{ color: 'var(--red)' }}>{err}</div>}
        {d && (
          <>
            <div style={{ ...box, display: 'flex', alignItems: 'center', gap: 14, flexWrap: 'wrap' }}>
              <div style={{ flex: 1 }}>
                <div style={{ fontWeight: 800 }}>Next run: Wednesday {fmtDate(d.next_run_date)}</div>
                <div style={{ fontSize: 12, color: 'var(--ink3)' }}>Board approvals up to Tuesday 6 pm (Dubai) join it. Later ones wait for the following week.</div>
              </div>
              {d.can_act && <button disabled={busy} onClick={open} className="tbtn tbtn-teal">{busy ? 'Opening…' : 'Open this week’s run'}</button>}
            </div>
            {d.runs.length === 0 && <div style={{ color: 'var(--ink3)' }}>No runs yet.</div>}
            {d.runs.map(r => (
              <Link key={r.id} href={`/finance/runs/${r.id}`} style={{ ...box, display: 'flex', gap: 14, alignItems: 'center', textDecoration: 'none', color: 'var(--ink)' }}>
                <strong style={{ flex: 1 }}>Wednesday {fmtDate(r.run_date)}</strong>
                <span style={{ fontSize: 13, color: 'var(--ink2)' }}>{r.waiting} waiting · {r.paid} paid</span>
                <span style={{ ...smallBtn, cursor: 'default' }}>{r.status === 'open' ? 'Open' : 'Closed'}</span>
              </Link>
            ))}
          </>
        )}
      </div>
      {toast && <Toast message={toast.message} type={toast.type} onClose={() => setToast(null)} />}
    </div>
  )
}
