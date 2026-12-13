/**
 * /api/finance/rates — one fixed exchange rate per currency per month, to USD (PRD 3.7).
 *   GET ?months=6                any signed-in staff (totals are shown in USD to everyone)
 *   PUT {currency, month 'YYYY-MM', rate_to_usd}   finance admins: set or change that month's rate (old and new are audit-logged)
 * USD is always 1 and is not stored. A paid request keeps the rate it was paid at, so changing a rate never moves past figures.
 */
import { NextRequest, NextResponse } from 'next/server'
import { supabaseAdmin } from '@/app/lib/supabase'
import { requireFp, can } from '@/app/lib/finance-portal/access'
import { logAudit } from '@/app/lib/finance-portal/audit'

export const runtime = 'nodejs'

export async function GET(req: NextRequest) {
  const a = await requireFp(req)
  if (!a.ok) return a.res
  const n = Math.min(24, Math.max(1, Number(new URL(req.url).searchParams.get('months')) || 6))
  const since = new Date(); since.setUTCDate(1); since.setUTCMonth(since.getUTCMonth() - n)
  const until = new Date(); until.setUTCDate(1); until.setUTCMonth(until.getUTCMonth() + 3)   // this month, the past, and up to 3 months ahead
  const { data, error } = await supabaseAdmin.from('fp_exchange_rates').select('id, currency, month, rate_to_usd')
    .gte('month', since.toISOString().slice(0, 10)).lte('month', until.toISOString().slice(0, 10)).order('month', { ascending: false }).order('currency')
  if (error) return NextResponse.json({ error: 'Could not load' }, { status: 500 })
  return NextResponse.json(data)
}

export async function PUT(req: NextRequest) {
  const a = await requireFp(req, can.financeAdmin, 'Only finance admins set exchange rates')
  if (!a.ok) return a.res
  const b = await req.json().catch(() => null)
  const currency = typeof b?.currency === 'string' ? b.currency.trim().toUpperCase() : ''
  const rate = Number(b?.rate_to_usd)
  if (!/^[A-Z]{3}$/.test(currency) || currency === 'USD') return NextResponse.json({ error: 'A 3-letter currency other than USD is required (USD is always 1)' }, { status: 400 })
  if (typeof b?.month !== 'string' || !/^\d{4}-(0[1-9]|1[0-2])$/.test(b.month)) return NextResponse.json({ error: 'month must look like 2027-01' }, { status: 400 })
  if (!Number.isFinite(rate) || rate <= 0 || rate > 100000) return NextResponse.json({ error: 'rate_to_usd must be a positive number (how many US dollars one unit is worth)' }, { status: 400 })
  const month = `${b.month}-01`
  const { data: old } = await supabaseAdmin.from('fp_exchange_rates').select('id, rate_to_usd').eq('currency', currency).eq('month', month).maybeSingle()
  const { error } = old
    ? await supabaseAdmin.from('fp_exchange_rates').update({ rate_to_usd: rate, set_by: a.ctx.staffId }).eq('id', old.id)
    : await supabaseAdmin.from('fp_exchange_rates').insert({ currency, month, rate_to_usd: rate, set_by: a.ctx.staffId })
  if (error) return NextResponse.json({ error: 'Could not save' }, { status: 500 })
  try { await logAudit({ actorId: a.ctx.staffId, action: old ? 'rate.update' : 'rate.create', recordType: 'exchange_rate', recordId: `${currency}:${b.month}`, oldValues: old ? { rate_to_usd: Number(old.rate_to_usd) } : null, newValues: { currency, month: b.month, rate_to_usd: rate } }) }
  catch (e) { console.error(e); return NextResponse.json({ error: 'Saved, but the audit log failed — tell Madhu' }, { status: 500 }) }
  return NextResponse.json({ ok: true })
}
