import { NextRequest, NextResponse } from 'next/server'
import { supabaseAdmin } from '@/app/lib/supabase'

// GET  ?event_id=X   — fetch budget + category allocations for an event
// POST              — set / update budget and category allocations (upsert)
//
// allocations format in POST body:
//   allocations: [{ category_id: string, planned_amount: number }, ...]

export async function GET(req: NextRequest) {
  const event_id = new URL(req.url).searchParams.get('event_id')
  if (!event_id) return NextResponse.json({ error: 'event_id required' }, { status: 400 })

  const [budgetRes, allocRes] = await Promise.all([
    supabaseAdmin
      .from('event_budgets')
      .select('*')
      .eq('event_id', event_id)
      .maybeSingle(),

    supabaseAdmin
      .from('event_budget_allocations')
      .select('id, category_id, planned_amount, updated_at, category:category_id ( id, name, sort_order )')
      .eq('event_id', event_id)
      .order('category(sort_order)', { ascending: true }),
  ])

  if (budgetRes.error) return NextResponse.json({ error: budgetRes.error.message }, { status: 500 })
  if (allocRes.error)  return NextResponse.json({ error: allocRes.error.message },  { status: 500 })

  return NextResponse.json({ budget: budgetRes.data ?? null, allocations: allocRes.data ?? [] })
}

export async function POST() {
  // Event budgets and expenses moved to the Finance Portal (Release 1b): budgets at /finance/budgets, payment requests at /finance/requests.
  // This old route had no permission checks and could hard-delete records, so writing through it is switched off.
  return NextResponse.json({ error: 'Event budgets and expenses are now handled in the Finance Portal (/finance).' }, { status: 410 })
}

