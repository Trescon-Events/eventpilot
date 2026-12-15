/** GET /api/finance/me — the signed-in person's Finance Portal roles, for menus and buttons (never a permission check by itself). */
import { NextRequest, NextResponse } from 'next/server'
import { requireFp, can } from '@/app/lib/finance-portal/access'

export const runtime = 'nodejs'

export async function GET(req: NextRequest) {
  const a = await requireFp(req)
  if (!a.ok) return a.res
  const c = a.ctx
  return NextResponse.json({
    staffId: c.staffId, name: c.name, isOwner: c.isOwner, roles: [...c.roles],
    can: {
      financeAdmin: can.financeAdmin(c), board: can.boardAct(c), payer: can.payer(c), reviewer: can.anyReviewer(c),
      seeAll: can.seeAll(c), auditLog: can.auditLog(c), overview: can.overview(c),
    },
  })
}
