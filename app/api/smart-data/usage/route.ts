import { NextRequest, NextResponse } from 'next/server'
import { requireSmartData } from '@/app/lib/smart-data/access'
import { readBalances } from '@/app/lib/smart-data/credits'
import { supabaseAdmin } from '@/app/lib/supabase'

/* Credits by provider and by person over the last N days (PRD 7 and 8). DRT lead and admin only. */
export async function GET(req: NextRequest) {
  const who = await requireSmartData(req, 'lead')
  if ('error' in who) return who.error
  const days = Math.min(365, Math.max(1, Number(req.nextUrl.searchParams.get('days')) || 30))
  const since = new Date(Date.now() - days * 864e5).toISOString()
  type Row = { provider: string; operation: string; staff_id: string | null; event_id: string | null; calls: number; credits: number; estimated: number; uncertain: number }
  const rows: Row[] = [], balances = readBalances()
  for (let from = 0; ; from += 1000) {
    const { data, error } = await supabaseAdmin.rpc('ld_usage', { p_since: since }).order('provider').order('operation').order('staff_id').order('event_id').range(from, from + 999)
    if (error) return NextResponse.json({ error: error.message }, { status: 500 })
    rows.push(...(data as Row[]))
    if (data.length < 1000) break
  }
  const sum = (key: (r: Row) => string | null) => {
    const m = new Map<string, { credits: number; calls: number; estimated: number }>()
    for (const r of rows) {
      const k = key(r)
      if (!k) continue
      const v = m.get(k) ?? { credits: 0, calls: 0, estimated: 0 }
      v.credits += Number(r.credits); v.calls += Number(r.calls); v.estimated += Number(r.estimated)
      m.set(k, v)
    }
    return [...m.entries()].map(([name, v]) => ({ name, ...v })).sort((a, b) => b.credits - a.credits)
  }
  const spent = await supabaseAdmin.rpc('ld_usage_requests', { p_since: since }).order('credits', { ascending: false }).limit(200)
  if (spent.error) return NextResponse.json({ error: spent.error.message }, { status: 500 })
  const asked = await supabaseAdmin.from('ld_requests').select('id, number, name').in('id', spent.data.map((x: { request_id: string }) => x.request_id))
  const requestName = new Map((asked.data ?? []).map(x => [x.id, `${x.number}. ${x.name}`]))
  const ids = [...new Set(rows.map(r => r.staff_id).filter((x): x is string => !!x))]
  const eventIds = [...new Set(rows.map(r => r.event_id).filter((x): x is string => !!x))]
  const [{ data: staff }, { data: events }] = await Promise.all([
    supabaseAdmin.from('staff_members').select('id, name').in('id', ids),
    supabaseAdmin.from('events').select('id, name').in('id', eventIds),
  ])
  const nameOf = new Map([...(staff ?? []), ...(events ?? [])].map(x => [x.id, x.name as string]))
  return NextResponse.json({
    days, balances: await balances,
    byRequest: (spent.data as { request_id: string; calls: number; credits: number; estimated: number }[]).map(x => ({ name: requestName.get(x.request_id) ?? 'Deleted request', calls: Number(x.calls), credits: Number(x.credits), estimated: Number(x.estimated) })),
    byProvider: sum(r => `${r.provider} · ${r.operation}`),
    byPerson: sum(r => r.staff_id && (nameOf.get(r.staff_id) ?? 'Unknown')),
    byEvent: sum(r => r.event_id && (nameOf.get(r.event_id) ?? 'Unknown')),
    uncertain: rows.reduce((n, r) => n + Number(r.uncertain), 0),
  })
}
