/* Turns a Report (reports.ts) into a formatted spreadsheet: title, the filters used, a frozen header row, currency formats, bold totals,
   original-currency and USD columns. Built on the server so the download goes through the permission check and the audit log. */
import type { Report, Cell } from './reports'

const NAVY = 'FF12344D', GREY = 'FF5B6470', LINE = { style: 'thin' as const, color: { argb: 'FFD5D9DE' } }

export async function reportToXlsx(rep: Report, generatedBy: string): Promise<Buffer> {
  const ExcelJS = (await import('exceljs')).default
  const wb = new ExcelJS.Workbook(); wb.created = new Date()
  const ws = wb.addWorksheet(rep.title.slice(0, 31).replace(/[\\/?*[\]:]/g, '-'))
  const n = rep.columns.length
  ws.addRow([rep.title]); ws.mergeCells(1, 1, 1, Math.max(n, 2)); ws.getCell(1, 1).font = { bold: true, size: 15, color: { argb: NAVY } }; ws.getRow(1).height = 26
  ws.addRow([rep.subtitle]); ws.mergeCells(2, 1, 2, Math.max(n, 2)); ws.getCell(2, 1).font = { size: 10, color: { argb: GREY } }
  ws.addRow([`Generated ${new Date().toISOString().slice(0, 16).replace('T', ' ')} UTC by ${generatedBy} · Finance Portal`]); ws.mergeCells(3, 1, 3, Math.max(n, 2)); ws.getCell(3, 1).font = { size: 9, italic: true, color: { argb: GREY } }
  const hr = 4
  const header = ws.addRow(rep.columns.map(c => c.header)); header.height = 30
  header.eachCell(c => { c.font = { bold: true, color: { argb: 'FFFFFFFF' } }; c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: NAVY } }; c.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true }; c.border = { top: LINE, left: LINE, bottom: LINE, right: LINE } })
  const put = (cell: import('exceljs').Cell, v: Cell, date: boolean) => {
    if (v === null || v === undefined) { cell.value = null; return }
    if (typeof v === 'object') { cell.value = v.n; cell.numFmt = `#,##0.00 "${v.cur}"`; cell.alignment = { horizontal: 'right', vertical: 'top' }; return }
    if (typeof v === 'number') { cell.value = v; cell.alignment = { horizontal: 'right', vertical: 'top' }; return }
    if (date && /^\d{4}-\d{2}-\d{2}/.test(v)) { cell.value = new Date(`${v.slice(0, 10)}T00:00:00Z`); cell.numFmt = 'yyyy-mm-dd'; cell.alignment = { horizontal: 'center', vertical: 'top' }; return }
    cell.value = v; cell.alignment = { vertical: 'top', wrapText: true }
  }
  for (const r of rep.rows) {
    const row = ws.addRow(Array(n).fill(null))
    r.cells.forEach((v, i) => put(row.getCell(i + 1), v, !!rep.columns[i]?.date))
    row.eachCell({ includeEmpty: true }, c => { c.border = { top: LINE, left: LINE, bottom: LINE, right: LINE } })
    if (r.kind === 'group') { ws.mergeCells(row.number, 1, row.number, n); row.getCell(1).font = { bold: true, color: { argb: 'FFFFFFFF' } }; row.getCell(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1F6F6B' } } }
    if (r.kind === 'total') row.eachCell({ includeEmpty: true }, c => { c.font = { bold: true }; c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFEEF0F3' } } })
  }
  rep.columns.forEach((c, i) => { ws.getColumn(i + 1).width = c.width })
  ws.views = [{ state: 'frozen', ySplit: hr }]
  ws.pageSetup = { orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 0 }
  return Buffer.from(await wb.xlsx.writeBuffer())
}
