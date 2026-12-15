// event-dates: project-dates-ok — finance lists events by their Staff Portal project span (a label for picking an event), not to decide which days the event runs
/** GET /api/finance/events — a light list of events (id, name, dates) for pickers: the request form and approval rules. Any signed-in staff. */
import { NextRequest, NextResponse } from 'next/server'
import { supabaseAdmin } from '@/app/lib/supabase'
import { requireFp } from '@/app/lib/finance-portal/access'

export const runtime = 'nodejs'

export async function GET(req: NextRequest) {
  const a = await requireFp(req)
  if (!a.ok) return a.res
  const { data, error } = await supabaseAdmin.from('events').select('id, name, status, event_date, end_date')
    .order('event_date', { ascending: false, nullsFirst: false }).limit(300)
  if (error) return NextResponse.json({ error: 'Could not load events' }, { status: 500 })
  return NextResponse.json(data)
}
