/** POST /api/finance/requests/[id]/board {action: approve|hold|reject|ask_info, comment} — Board members (and Madhu) only. */
import { NextRequest, NextResponse } from 'next/server'
import { requireFp, can } from '@/app/lib/finance-portal/access'
import { loadRequest } from '@/app/lib/finance-portal/requests'
import { decideBoard } from '@/app/lib/finance-portal/workflow'

export const runtime = 'nodejs'

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const a = await requireFp(req, can.boardAct)
  if (!a.ok) return a.res
  const row = await loadRequest((await params).id)
  if (!row) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  const body = await req.json().catch(() => null)
  const action = body?.action
  if (!['approve', 'hold', 'reject', 'ask_info'].includes(action)) return NextResponse.json({ error: 'action must be approve, hold, reject or ask_info' }, { status: 400 })
  try {
    const r = await decideBoard(a.ctx, row, action, typeof body?.comment === 'string' ? body.comment : '')
    return r.ok ? NextResponse.json({ ok: true, status: r.status }) : NextResponse.json({ error: r.error }, { status: r.code })
  } catch (e) { console.error(e); return NextResponse.json({ error: 'Something went wrong recording the decision' }, { status: 500 }) }
}
