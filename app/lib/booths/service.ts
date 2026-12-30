import { randomBytes } from 'node:crypto'
import { supabaseAdmin } from '@/app/lib/supabase'
import { abortMultipart, completeMultipart, deleteObject, listParts, presignGet, presignPart, readFirstBytes, startMultipart, UPLOAD_PART_SIZE } from '@/app/lib/session-videos/storage'
import { staffForSection } from '@/app/lib/ops/section-access'
import { PORTAL_BASE, sendOpsNotice } from '@/app/lib/ops/vendor-auth/mail'
import { notifyStaff } from '@/app/lib/notify'
import { canEdit, contentMatches, extOf, fileProblem, MAX_FILE_BYTES, missingSlots, slotsFor, type BoothStatus, type BoothType } from './spec'

/* Booth artwork: one row per exhibitor booth, reached by the exhibitor through its private link (the token). Files go straight from the
   browser to the PRIVATE R2 bucket in parts, are checked (type, size, real contents) before they count, and are only ever read back
   through short-lived download links given to signed-in staff. */

export type BoothRow = {
  id: string; event_id: string; company_name: string; booth_type: BoothType; booth_number: string | null; is_corner: boolean; token: string; link_off: boolean
  status: BoothStatus; first_name: string | null; last_name: string | null; email: string | null; mobile: string | null
  submitted_at: string | null; team_note: string | null; created_by: string | null; created_at: string
}
export type FileRow = { id: string; booth_id: string; slot: string; file_name: string; size_bytes: number; path: string; upload_id: string | null; ready_at: string | null }

/** An expected problem, shown to the person as is. */
export class BoothError extends Error { constructor(message: string, readonly status = 400) { super(message) } }

export const newToken = (): string => randomBytes(32).toString('base64url')
export const boothLink = (token: string): string => `${PORTAL_BASE}/public/booth-artwork/${token}`

export async function boothByToken(token: string): Promise<BoothRow | null> {
  if (!/^[\w-]{43}$/.test(token)) return null
  const { data } = await supabaseAdmin.from('booth_artwork').select('*').eq('token', token).eq('link_off', false).maybeSingle()
  return data as BoothRow | null
}
export async function filesOf(boothIds: string[]): Promise<FileRow[]> {
  if (!boothIds.length) return []
  const { data, error } = await supabaseAdmin.from('booth_artwork_files').select('*').in('booth_id', boothIds).order('created_at')
  if (error) throw new Error(error.message)
  return (data ?? []) as FileRow[]
}

/** Files that count: arrived, checked, and for a panel this booth still has. */
export const readyFiles = (b: Pick<BoothRow, 'booth_type' | 'is_corner'>, files: FileRow[]): FileRow[] => {
  const keys = slotsFor(b.booth_type, b.is_corner).map(s => s.key)
  return files.filter(f => f.ready_at && keys.includes(f.slot))
}

async function dropFile(f: FileRow): Promise<void> {
  if (f.upload_id && !f.ready_at) await abortMultipart(f.path, f.upload_id)
  else await deleteObject(f.path)
  await supabaseAdmin.from('booth_artwork_files').delete().eq('id', f.id)
}
export async function deleteBooth(b: BoothRow): Promise<void> {
  for (const f of await filesOf([b.id])) await dropFile(f)
  const { error } = await supabaseAdmin.from('booth_artwork').delete().eq('id', b.id)
  if (error) throw new Error(error.message)
}

const assertOpen = (b: BoothRow) => { if (!canEdit(b.status)) throw new BoothError('Your artwork has already been submitted. To change a file, please contact your Trescon contact.', 409) }

export async function startUpload(b: BoothRow, slotKey: unknown, name: unknown, size: unknown) {
  assertOpen(b)
  const slot = slotsFor(b.booth_type, b.is_corner).find(s => s.key === slotKey)
  if (!slot || typeof name !== 'string' || typeof size !== 'number') throw new BoothError('Please choose a file again.')
  const problem = fileProblem(slot, name, size)
  if (problem) throw new BoothError(problem)
  // One unfinished upload per panel: starting again throws the earlier attempt away.
  for (const f of await filesOf([b.id])) if (f.slot === slot.key && !f.ready_at) await dropFile(f)

  const id = crypto.randomUUID()
  const path = `booth-artwork/${b.event_id}/${b.id}/${slot.key}/${id}.${extOf(name)}`
  const uploadId = await startMultipart(path, 'application/octet-stream')
  const { error } = await supabaseAdmin.from('booth_artwork_files').insert({ id, booth_id: b.id, slot: slot.key, file_name: name.slice(-200), size_bytes: size, path, upload_id: uploadId })
  if (error) { await abortMultipart(path, uploadId); throw new Error(error.message) }
  return { file_id: id, part_size: UPLOAD_PART_SIZE, parts: Math.ceil(size / UPLOAD_PART_SIZE) }
}

async function pendingFile(b: BoothRow, fileId: unknown): Promise<FileRow & { upload_id: string }> {
  assertOpen(b)
  const f = (await filesOf([b.id])).find(x => x.id === fileId)
  if (!f?.upload_id || f.ready_at) throw new BoothError('This upload is no longer open. Please choose the file again.', 409)
  return f as FileRow & { upload_id: string }
}
export async function partUrl(b: BoothRow, fileId: unknown, part: unknown): Promise<string> {
  const f = await pendingFile(b, fileId)
  if (!Number.isInteger(part) || (part as number) < 1 || (part as number) > Math.ceil(f.size_bytes / UPLOAD_PART_SIZE)) throw new BoothError('Unknown part.')
  return presignPart(f.path, f.upload_id, part as number)
}

export async function finishUpload(b: BoothRow, fileId: unknown): Promise<void> {
  const f = await pendingFile(b, fileId)
  const slot = slotsFor(b.booth_type, b.is_corner).find(s => s.key === f.slot)
  const parts = await listParts(f.path, f.upload_id)
  const total = parts.reduce((n, p) => n + p.Size, 0)
  if (!slot || total !== Number(f.size_bytes) || total > MAX_FILE_BYTES) { await dropFile(f); throw new BoothError('The file did not arrive complete. Please upload it again.') }
  await completeMultipart(f.path, f.upload_id, parts)
  if (!contentMatches(extOf(f.file_name), await readFirstBytes(f.path))) {
    await dropFile({ ...f, upload_id: null })
    throw new BoothError(`${slot.label}: this does not look like a real .${extOf(f.file_name)} file. Please export it again and retry.`)
  }
  const { error } = await supabaseAdmin.from('booth_artwork_files').update({ ready_at: new Date().toISOString(), upload_id: null }).eq('id', f.id)
  if (error) throw new Error(error.message)
  // The new file replaces the earlier one for this panel only once it is safely in.
  for (const old of await filesOf([b.id])) if (old.slot === f.slot && old.id !== f.id && old.ready_at) await dropFile(old)
}

const clean = (v: unknown, max: number): string => (typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max) : '')

export async function submitBooth(b: BoothRow, body: Record<string, unknown>): Promise<void> {
  assertOpen(b)
  const contact = { first_name: clean(body.first_name, 100), last_name: clean(body.last_name, 100), email: clean(body.email, 200), mobile: clean(body.mobile, 40) }
  if (!contact.first_name || !contact.last_name) throw new BoothError('Please add your first and last name.')
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(contact.email)) throw new BoothError('Please add a valid email address.')
  if ((contact.mobile.match(/\d/g) ?? []).length < 6) throw new BoothError('Please add a valid mobile number, with the country code.')
  if (body.terms !== true) throw new BoothError('Please accept the terms.')
  const missing = missingSlots(b.booth_type, b.is_corner, readyFiles(b, await filesOf([b.id])).map(f => f.slot))
  if (missing.length) throw new BoothError(`Still missing: ${missing.join(', ')}.`)

  const now = new Date().toISOString()
  // Only one submit can win, so a double click cannot notify the team twice.
  const { data, error } = await supabaseAdmin.from('booth_artwork').update({ ...contact, terms_accepted_at: now, submitted_at: now, status: 'submitted' })
    .eq('id', b.id).in('status', ['waiting', 'changes']).select('id')
  if (error) throw new Error(error.message)
  if (!data?.length) throw new BoothError('Your artwork has already been submitted.', 409)
  await tellTeam(b).catch(e => console.error('[booth-artwork] team notice failed (submission is saved):', e))
}

async function tellTeam(b: BoothRow): Promise<void> {
  const [{ data: event }, { staff }, { data: creator }] = await Promise.all([
    supabaseAdmin.from('events').select('name').eq('id', b.event_id).maybeSingle(),
    staffForSection(b.event_id, 'booths'),
    b.created_by ? supabaseAdmin.from('staff_members').select('id, name, email').eq('id', b.created_by).maybeSingle() : Promise.resolve({ data: null }),
  ])
  const people = new Map([...staff, ...(creator?.email ? [creator] : [])].map(s => [s.id as string, s.email as string]))
  const path = `/admin/events/${b.event_id}/operations/booths`
  const title = `Booth artwork ${b.status === 'changes' ? 're-submitted' : 'received'}: ${b.company_name}`
  const message = `${b.company_name}${b.booth_number ? ` (booth ${b.booth_number})` : ''} has sent the artwork for ${event?.name ?? 'the event'}. Please check it before it goes to the booth builder.`
  await Promise.all([
    sendOpsNotice({ to: [...people.values()], subject: title, heading: title, message, link: { href: `${PORTAL_BASE}${path}`, label: 'Open Booth Artwork' } }),
    notifyStaff([...people.keys()], { type: 'booth_artwork_submitted', title, body: message, link: path, eventId: b.event_id }),
  ])
}

/** A short-lived link that saves the file under a name the booth builder can recognise. */
export function downloadLink(b: BoothRow, f: FileRow): Promise<string> {
  const label = slotsFor(b.booth_type, b.is_corner).find(s => s.key === f.slot)?.label ?? f.slot
  const company = b.company_name.replace(/[^\w .()-]+/g, '').trim().slice(0, 60) || 'Booth'
  return presignGet(f.path, 300, `${[company, b.booth_number, label].filter(Boolean).join(' - ')}.${extOf(f.file_name)}`)
}
