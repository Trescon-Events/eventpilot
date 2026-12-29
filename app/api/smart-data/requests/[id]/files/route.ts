import { NextRequest, NextResponse } from 'next/server'
import { randomUUID } from 'crypto'
import { bad, mayWork, withRequest } from '@/app/lib/smart-data/guarded'
import { supabaseAdmin } from '@/app/lib/supabase'
import { ok } from '@/app/lib/smart-data/db'
import { audit } from '@/app/lib/smart-data/requests'

/* Files the requester attaches for DRT to read (a PDF directory, a Word brief). Kept in a private bucket and only handed out through this route. */
const TYPES: Record<string, string> = { pdf: 'application/pdf', doc: 'application/msword', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', xls: 'application/vnd.ms-excel', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', csv: 'text/csv', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg' }
const BUCKET = 'smart-data-files', MAX = 25 * 1024 * 1024
type Ctx = { params: Promise<{ id: string }> }

export const POST = (req: NextRequest, { params }: Ctx) => withRequest(req, params, async (who, r) => {
  if (r.requester_id !== who.staffId && !mayWork(who, r)) return bad('Only the requester or the DRT member on this request can add files.', 403)
  const file = (await req.formData().catch(() => null))?.get('file')
  if (!(file instanceof File)) return bad('Choose a file.')
  const ext = file.name.split('.').pop()?.toLowerCase() ?? '', type = TYPES[ext]
  if (!type) return bad('Use a PDF, Word, Excel, CSV or image file.')
  if (!file.size || file.size > MAX) return bad('The file must be under 25 MB.')
  if (((await supabaseAdmin.from('ld_request_files').select('id', { count: 'exact', head: true }).eq('request_id', r.id)).count ?? 0) >= 20) return bad('A request can have up to 20 files.')
  const path = `${r.id}/${randomUUID()}.${ext}`
  ok(await supabaseAdmin.storage.from(BUCKET).upload(path, new Uint8Array(await file.arrayBuffer()), { contentType: type }))
  ok(await supabaseAdmin.from('ld_request_files').insert({ request_id: r.id, name: file.name.slice(0, 200), path, size: file.size, added_by: who.staffId }))
  await audit(r.id, who.staffId, 'file', { name: file.name.slice(0, 200) }, r.event_id)
  return NextResponse.json({ ok: true })
})

export const GET = (req: NextRequest, { params }: Ctx) => withRequest(req, params, async (_who, r) => {
  const id = req.nextUrl.searchParams.get('file') ?? ''
  const f = /^[0-9a-f-]{36}$/i.test(id) ? ok(await supabaseAdmin.from('ld_request_files').select('name, path').eq('id', id).eq('request_id', r.id).maybeSingle()) : null
  if (!f) return bad('This file was not found.', 404)
  const blob = ok(await supabaseAdmin.storage.from(BUCKET).download(f.path))!
  return new NextResponse(blob, { headers: { 'Content-Type': 'application/octet-stream', 'X-Content-Type-Options': 'nosniff', 'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(f.name)}`, 'Cache-Control': 'no-store' } })
})
