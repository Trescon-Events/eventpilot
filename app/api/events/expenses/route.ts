import { NextRequest, NextResponse } from 'next/server'
import { supabaseAdmin } from '@/app/lib/supabase'

// GET    ?event_id=X  — list all expenses for an event
// POST               — add an expense
// PATCH              — update an expense
// DELETE ?id=X       — delete an expense

export async function GET(req: NextRequest) {
  const event_id = new URL(req.url).searchParams.get('event_id')
  if (!event_id) return NextResponse.json({ error: 'event_id required' }, { status: 400 })

  const { data, error } = await supabaseAdmin
    .from('event_expenses')
    .select(`
      id, description, amount, expense_currency, exchange_rate, converted_amount,
      expense_date, receipt_ref, notes, created_at,
      vendor_name, po_number, invoice_number, payment_status,
      approval_status, approved_by, approved_at,
      logged_by ( id, name ),
      category:category_id ( id, name, parent_id )
    `)
    .eq('event_id', event_id)
    .order('expense_date', { ascending: false })

  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  return NextResponse.json(data)
}

export async function POST() {
  // Event budgets and expenses moved to the Finance Portal (Release 1b): budgets at /finance/budgets, payment requests at /finance/requests.
  // This old route had no permission checks and could hard-delete records, so writing through it is switched off.
  return NextResponse.json({ error: 'Event budgets and expenses are now handled in the Finance Portal (/finance).' }, { status: 410 })
}


export async function PATCH() {
  // Event budgets and expenses moved to the Finance Portal (Release 1b): budgets at /finance/budgets, payment requests at /finance/requests.
  // This old route had no permission checks and could hard-delete records, so writing through it is switched off.
  return NextResponse.json({ error: 'Event budgets and expenses are now handled in the Finance Portal (/finance).' }, { status: 410 })
}


export async function DELETE() {
  // Event budgets and expenses moved to the Finance Portal (Release 1b): budgets at /finance/budgets, payment requests at /finance/requests.
  // This old route had no permission checks and could hard-delete records, so writing through it is switched off.
  return NextResponse.json({ error: 'Event budgets and expenses are now handled in the Finance Portal (/finance).' }, { status: 410 })
}

