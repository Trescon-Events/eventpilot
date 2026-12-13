/**
 * /api/finance/requests/[id]/documents — invoices, quotes, POs and receipts, kept in PRIVATE storage (never a public link).
 *   POST   multipart: file + kind      the requester attaches a file (until the request is paid / cancelled / rejected)
 *   PATCH  {document_id}               void a wrong file (requester while it is a draft or sent back, or a finance admin). The file and
 *                                       row are kept for the record; it just disappears from the lists.
 * Downloading goes through /api/finance/documents/[id], which checks the person and logs every download.
 */
import { NextRequest, NextResponse } from 'next/server'
import { randomUUID } from 'node:crypto'
import { supabaseAdmin } from '@/app/lib/supabase'
import { requireFp, can, isUuid } from '@/app/lib/finance-portal/access'
import { loadRequest, DOC_KINDS } from '@/app/lib/finance-portal/requests'
import { logAudit } from '@/app/lib/finance-portal/audit'
import { azureConfigured, azureUpload, azureDelete } from '@/app/lib/storage/azure-blob'

export const runtime = 'nodejs'
export const maxDuration = 60
const MAX_BYTES = 15 * 1024 * 1024
const MIME = new Set(['application/pdf', 'image/png', 'image/jpeg', 'image/webp', 'image/heic', 'text/csv',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'message/rfc822'])
const safeName = (n: string) => n.normalize('NFKD').replace(/[^\w.\- ]+/g, '').trim().replace(/\s+/g, '_').slice(-80) || 'file'

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const a = await requireFp(req)
  if (!a.ok) return a.res
  const row = await loadRequest((await params).id)
  if (!row || row.requested_by !== a.ctx.staffId) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  if (['paid', 'cancelled', 'rejected'].includes(row.status) || row.locked) return NextResponse.json({ error: 'Files cannot be added to this request any more' }, { status: 409 })
  if (!azureConfigured()) return NextResponse.json({ error: 'File storage is not set up on this server' }, { status: 503 })

  const form = await req.formData().catch(() => null)
  const file = form?.get('file'), kind = String(form?.get('kind') ?? 'other')
  if (!(file instanceof File)) return NextResponse.json({ error: 'Choose a file' }, { status: 400 })
  if (!(DOC_KINDS as readonly string[]).includes(kind) || kind === 'proof_of_payment') return NextResponse.json({ error: 'Choose what kind of file this is' }, { status: 400 })
  if (file.size === 0 || file.size > MAX_BYTES) return NextResponse.json({ error: 'The file must be under 15 MB' }, { status: 400 })
  const mime = file.type || 'application/octet-stream'
  if (!MIME.has(mime)) return NextResponse.json({ error: 'Use a PDF, image, Word, Excel, CSV or email file' }, { status: 400 })

  const id = randomUUID()
  const path = `finance-portal/${row.id}/${id}-${safeName(file.name)}`
  await azureUpload('docs', path, new Uint8Array(await file.arrayBuffer()), mime)
  const { error } = await supabaseAdmin.from('fp_documents').insert({ id, request_id: row.id, kind, file_name: file.name.slice(0, 200), storage_path: path, mime_type: mime, size_bytes: file.size, uploaded_by: a.ctx.staffId })
  if (error) { await azureDelete('docs', path).catch(() => {}); return NextResponse.json({ error: 'Could not save the file' }, { status: 500 }) }
  try { await logAudit({ actorId: a.ctx.staffId, action: 'document.upload', recordType: 'document', recordId: id, requestId: row.id, newValues: { kind, file_name: file.name, size_bytes: file.size } }) }
  catch (e) { console.error(e); return NextResponse.json({ error: 'Saved, but the audit log failed — tell Madhu' }, { status: 500 }) }
  if (kind === 'invoice' && row.kind === 'vendor_payment' && row.stage === 'planned') {
    // The invoice has arrived: the heads-up becomes "invoice received", which is what lets finance send it to the Board.
    const { error: se } = await supabaseAdmin.from('fp_requests').update({ stage: 'invoice_received', updated_at: new Date().toISOString() }).eq('id', row.id)
    if (!se) await logAudit({ actorId: a.ctx.staffId, action: 'request.stage', recordType: 'request', recordId: row.id, requestId: row.id, oldValues: { stage: 'planned' }, newValues: { stage: 'invoice_received' }, note: 'Invoice attached' }).catch(console.error)
  }
  return NextResponse.json({ ok: true, id })
}

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const a = await requireFp(req)
  if (!a.ok) return a.res
  const row = await loadRequest((await params).id)
  if (!row) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  const mineOpen = row.requested_by === a.ctx.staffId && (row.status === 'planned' || row.status === 'sent_back')
  if (!mineOpen && !can.financeAdmin(a.ctx)) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  if (row.locked) return NextResponse.json({ error: 'The request is paid and locked' }, { status: 409 })
  const body = await req.json().catch(() => null)
  if (!isUuid(body?.document_id)) return NextResponse.json({ error: 'document_id required' }, { status: 400 })
  const { data: doc } = await supabaseAdmin.from('fp_documents').select('id, kind, file_name, voided_at').eq('id', body.document_id).eq('request_id', row.id).maybeSingle()
  if (!doc || doc.voided_at) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  const { error } = await supabaseAdmin.from('fp_documents').update({ voided_at: new Date().toISOString(), voided_by: a.ctx.staffId }).eq('id', doc.id)
  if (error) return NextResponse.json({ error: 'Could not remove the file' }, { status: 500 })
  try { await logAudit({ actorId: a.ctx.staffId, action: 'document.void', recordType: 'document', recordId: doc.id, requestId: row.id, oldValues: { kind: doc.kind, file_name: doc.file_name } }) }
  catch (e) { console.error(e); return NextResponse.json({ error: 'Saved, but the audit log failed — tell Madhu' }, { status: 500 }) }
  return NextResponse.json({ ok: true })
}
