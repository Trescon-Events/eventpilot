/**
 * GET /api/finance/audit?request=&person=&action=&from=&to=&before= — the audit log: who did what, to which record, when, old and new values.
 * Finance admins, the Board and Madhu only. 100 rows per page, newest first; pass `before` (the last id seen) for the next page.
 * `request` takes an FP-number (FP-000123, or just 123) or a request id; `person` a staff id; `from`/`to` are dates (YYYY-MM-DD).
 */
import { NextRequest, NextResponse } from 'next/server'
import { supabaseAdmin } from '@/app/lib/supabase'
import { requireFp, can, isUuid } from '@/app/lib/finance-portal/access'

export const runtime = 'nodejs'
const isDate = (s: string | null): s is string => !!s && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s))
type Named = { name: string } | { name: string }[] | null
const nm = (v: Named) => (Array.isArray(v) ? v[0]?.name : v?.name) ?? null

export async function GET(req: NextRequest) {
  const a = await requireFp(req, can.auditLog)
  if (!a.ok) return a.res
  const sp = req.nextUrl.searchParams
  let q = supabaseAdmin.from('fp_audit_log').select('id, created_at, action, record_type, record_id, request_id, old_values, new_values, note, actor:actor_id(name), request:request_id(number)').order('id', { ascending: false }).limit(100)
  const rq = (sp.get('request') ?? '').trim()
  if (rq) {
    if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(rq)) q = q.eq('request_id', rq)
    else {
      const num = Number(rq.replace(/^FP-/i, ''))
      if (!Number.isInteger(num) || num < 1) return NextResponse.json({ error: 'Enter a request number like FP-000123' }, { status: 400 })
      const { data } = await supabaseAdmin.from('fp_requests').select('id').eq('number', num).maybeSingle()
      if (!data) return NextResponse.json({ rows: [], next: null })
      q = q.eq('request_id', data.id)
    }
  }
  const person = sp.get('person'); if (person) { if (!isUuid(person)) return NextResponse.json({ error: 'Bad person' }, { status: 400 }); q = q.eq('actor_id', person) }
  const action = (sp.get('action') ?? '').trim(); if (action) q = q.ilike('action', `${action.replace(/[%_,()]/g, '')}%`)
  const from = sp.get('from'), to = sp.get('to')
  if (from) { if (!isDate(from)) return NextResponse.json({ error: 'Bad from date' }, { status: 400 }); q = q.gte('created_at', `${from}T00:00:00+04:00`) }
  if (to) { if (!isDate(to)) return NextResponse.json({ error: 'Bad to date' }, { status: 400 }); q = q.lt('created_at', `${new Date(Date.parse(`${to}T00:00:00Z`) + 86400000).toISOString().slice(0, 10)}T00:00:00+04:00`) }
  const before = Number(sp.get('before')); if (Number.isInteger(before) && before > 0) q = q.lt('id', before)
  const { data, error } = await q
  if (error) { console.error(error); return NextResponse.json({ error: 'Could not load' }, { status: 500 }) }
  const rows = (data ?? []).map(r => ({ id: r.id, at: r.created_at, action: r.action, record_type: r.record_type, record_id: r.record_id, request_id: r.request_id,
    ref: (() => { const x = r.request as { number: number } | { number: number }[] | null; const num = Array.isArray(x) ? x[0]?.number : x?.number; return num ? `FP-${String(num).padStart(6, '0')}` : null })(),
    actor: nm(r.actor as Named) ?? 'System (scheduled job)', old_values: r.old_values, new_values: r.new_values, note: r.note }))
  return NextResponse.json({ rows, next: rows.length === 100 ? rows[rows.length - 1].id : null })
}
