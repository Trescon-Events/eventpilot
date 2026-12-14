/**
 * GET /api/finance/reports/[key]?run_id=&weeks=&format=xlsx     key = run | pending | upcoming | renewals | monthly | vendors | forecast (monthly and forecast take &year=, forecast also &event_id=)
 * Returns the report as JSON for the screen, or as a formatted spreadsheet with format=xlsx. What is in a report is limited to what the signed-in
 * person may see (the Wednesday run is for finance admins, payers, viewers and the Board). Every spreadsheet download is audit-logged.
 */
import { NextRequest, NextResponse } from 'next/server'
import { requireFp, isUuid } from '@/app/lib/finance-portal/access'
import { buildReport, REPORT_KEYS, type ReportKey } from '@/app/lib/finance-portal/reports'
import { reportToXlsx } from '@/app/lib/finance-portal/report-xlsx'
import { logAudit } from '@/app/lib/finance-portal/audit'

export const runtime = 'nodejs'
export const maxDuration = 60

export async function GET(req: NextRequest, { params }: { params: Promise<{ key: string }> }) {
  const a = await requireFp(req)
  if (!a.ok) return a.res
  const key = (await params).key as ReportKey
  if (!REPORT_KEYS.includes(key)) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  const sp = req.nextUrl.searchParams
  const runId = sp.get('run_id'); if (runId && !isUuid(runId)) return NextResponse.json({ error: 'Bad run' }, { status: 400 })
  try {
    const eventId = sp.get('event_id'); if (eventId && !isUuid(eventId)) return NextResponse.json({ error: 'Bad event' }, { status: 400 })
    const rep = await buildReport(a.ctx, key, { runId, weeks: Number(sp.get('weeks')) || 8, year: Number(sp.get('year')) || undefined, eventId })
    if ('error' in rep) return NextResponse.json({ error: rep.error }, { status: rep.code })
    if (sp.get('format') !== 'xlsx') return NextResponse.json(rep)
    await logAudit({ actorId: a.ctx.staffId, action: 'report.download', recordType: 'report', recordId: key, newValues: { report: key, run_id: runId, weeks: sp.get('weeks'), year: sp.get('year'), event_id: eventId, rows: rep.rows.filter(r => r.kind === 'data').length } })
    const buf = await reportToXlsx(rep, a.ctx.name || 'staff')
    return new NextResponse(new Uint8Array(buf), { headers: {
      'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'Content-Disposition': `attachment; filename="finance-${key}-${new Date().toISOString().slice(0, 10)}.xlsx"`, 'Cache-Control': 'no-store' } })
  } catch (e) { console.error(e); return NextResponse.json({ error: 'Could not build the report' }, { status: 500 }) }
}
