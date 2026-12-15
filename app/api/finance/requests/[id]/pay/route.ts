/**
 * POST /api/finance/requests/[id]/pay — multipart: proof (file, REQUIRED), paid_date, amount_paid, bank_reference.
 * Finance admins and payers only. A request in an open run is paid inside the run; an URGENT Board-approved one can be paid outside it.
 * Stores the exchange rate of the payment month, locks the request, and writes the audit log.
 */
import { NextRequest, NextResponse } from 'next/server'
import { requireFp } from '@/app/lib/finance-portal/access'
import { canRunActions, markPaid } from '@/app/lib/finance-portal/runs'
import { canSeeRequest, loadRequest } from '@/app/lib/finance-portal/requests'

export const runtime = 'nodejs'
export const maxDuration = 60

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const a = await requireFp(req, canRunActions)
  if (!a.ok) return a.res
  const row = await loadRequest((await params).id)
  if (!row || !canSeeRequest(a.ctx, row)) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  const form = await req.formData().catch(() => null)
  const file = form?.get('proof')
  if (!(file instanceof File)) return NextResponse.json({ error: 'Attach the proof of payment — it is required' }, { status: 400 })
  const amountPaid = Number(String(form?.get('amount_paid') ?? '').replace(/,/g, ''))
  const ref = String(form?.get('bank_reference') ?? '').trim().slice(0, 100)
  try {
    const r = await markPaid(a.ctx, row, { paidDate: String(form?.get('paid_date') ?? ''), amountPaid: Math.round(amountPaid * 100) / 100, bankReference: ref || null, file })
    return r.ok ? NextResponse.json({ ok: true, outside_run: r.outsideRun }) : NextResponse.json({ error: r.error }, { status: r.code })
  } catch (e) { console.error(e); return NextResponse.json({ error: 'Something went wrong recording the payment' }, { status: 500 }) }
}
