/*
  Exchange rates (PRD 3.7): one fixed rate per currency per month, to USD, set by a finance admin.
  A request uses the rate for the month of its due date (or payment date once paid). If that month has no rate yet,
  the most recent EARLIER month is used and `exact` is false so screens can show a reminder.
*/
import { supabaseAdmin } from '@/app/lib/supabase'

/** 'YYYY-MM-DD' or 'YYYY-MM' -> 'YYYY-MM-01' */
export function monthStart(d: string): string { return `${d.slice(0, 7)}-01` }

export async function getRateToUsd(currency: string, onDate: string): Promise<{ rate: number; exact: boolean; month: string } | null> {
  const cur = currency.trim().toUpperCase()
  if (cur === 'USD') return { rate: 1, exact: true, month: monthStart(onDate) }
  const month = monthStart(onDate)
  const { data } = await supabaseAdmin.from('fp_exchange_rates').select('month, rate_to_usd')
    .eq('currency', cur).lte('month', month).order('month', { ascending: false }).limit(1)
  const row = data?.[0]
  if (!row) return null
  return { rate: Number(row.rate_to_usd), exact: row.month === month, month: row.month }
}
