/**
 * GET /api/finance/documents/[id] — download one file. The server checks who is asking, writes the download to the audit log
 * (if that fails, no file is sent), then streams the file from private storage. There is never a shareable link.
 */
import { NextRequest, NextResponse } from 'next/server'
import { supabaseAdmin } from '@/app/lib/supabase'
import { requireFp, isUuid } from '@/app/lib/finance-portal/access'
import { loadRequest, canSeeDocuments } from '@/app/lib/finance-portal/requests'
import { logAudit } from '@/app/lib/finance-portal/audit'
import { azureDownload } from '@/app/lib/storage/azure-blob'

export const runtime = 'nodejs'
export const maxDuration = 60

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const a = await requireFp(req)
  if (!a.ok) return a.res
  const id = (await params).id
  if (!isUuid(id)) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  const { data: doc } = await supabaseAdmin.from('fp_documents').select('id, request_id, file_name, mime_type, storage_path, voided_at').eq('id', id).maybeSingle()
  if (!doc || doc.voided_at) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  const row = await loadRequest(doc.request_id)
  if (!row || !canSeeDocuments(a.ctx, row)) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  try { await logAudit({ actorId: a.ctx.staffId, action: 'document.download', recordType: 'document', recordId: doc.id, requestId: row.id, note: doc.file_name }) }
  catch (e) { console.error(e); return NextResponse.json({ error: 'Could not log the download, so it was not sent' }, { status: 500 }) }
  const bytes = await azureDownload('docs', doc.storage_path)
  if (!bytes) return NextResponse.json({ error: 'The file is missing from storage — tell Madhu' }, { status: 404 })
  return new Response(bytes as unknown as BodyInit, { headers: {
    'Content-Type': doc.mime_type || 'application/octet-stream',
    'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(doc.file_name)}`,
    'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff',
  } })
}
